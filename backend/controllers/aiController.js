const asyncHandler = require('express-async-handler');
const User = require('../models/User');
const Resume = require('../models/Resume');
const Internship = require('../models/Internship');
const Application = require('../models/Application');
const AIStudentProfile = require('../models/AIStudentProfile');
const aiClient = require('../services/aiServiceClient');
const { calculateATSScore, generateSuggestions, extractResumeInfo } = require('../utils/atsScoring');
const { emitAIUpdate } = require('../utils/aiSocket');
const {
  isPresentNumber,
  buildAIProfileSet,
  buildResumeSyncSet,
  buildCoachIntelligence,
} = require('../utils/studentMetrics');

const mapInternshipForAI = (doc) => ({
  _id: doc._id,
  id: doc._id,
  title: doc.title,
  organization: doc.organization,
  company: doc.organization,
  department: doc.department,
  location: doc.location,
  stipend: doc.stipend,
  duration: doc.duration,
  description: doc.description,
  eligibility: doc.eligibility,
  skills: doc.skills || [],
  requiredSkills: doc.requiredSkills || doc.skills || [],
  preferredSkills: doc.preferredSkills || [],
  degreeRequirements: doc.degreeRequirements || [],
  branchRequirements: doc.branchRequirements || [],
  yearRequirements: doc.yearRequirements || [],
  experienceRequirements: doc.experienceRequirements,
  eligibilityConditions: doc.eligibilityConditions || [],
  deadline: doc.deadline,
});

const getApplicationsContext = async (userId) => {
  const apps = await Application.find({ student: userId })
    .populate('internship', 'title organization')
    .lean();
  return apps.map((a) => ({
    internshipId: a.internship?._id?.toString(),
    status: a.status,
    title: a.internship?.title,
  }));
};

const buildMemoryFromProfile = (profile, user) => ({
  interests: profile?.interests?.length ? profile.interests : user?.interests || [],
  past_ats_scores: (profile?.atsHistory || []).map((h) => h.score),
  preferences: profile?.preferences || {},
  past_recommendations: (profile?.recommendationHistory || []).slice(-10).map((r) => r.internshipId),
});

const persistAIProfile = async (userId, pipeline, user) => {
  // Missing/failed pipeline must not wipe last valid scores with zeros or nulls
  if (!pipeline?.profile) return null;

  const existing = await AIStudentProfile.findOne({ user: userId });
  const $set = buildAIProfileSet(pipeline, user, existing);

  const profile = await AIStudentProfile.findOneAndUpdate(
    { user: userId },
    { $set, $setOnInsert: { user: userId } },
    { upsert: true, new: true }
  );

  const resumeSet = buildResumeSyncSet(pipeline);
  if (Object.keys(resumeSet).length > 0) {
    const latestResume = await Resume.findOne({ user: userId }).sort({ createdAt: -1 });
    if (latestResume && latestResume.user.toString() === userId.toString()) {
      Object.assign(latestResume, resumeSet);
      await latestResume.save();
    }
  }

  if (isPresentNumber(pipeline.ats?.ats_score)) {
    await User.findByIdAndUpdate(userId, { atsScore: pipeline.ats.ats_score });
  }

  return profile;
};

const runAIPipelineForUser = async (userId, resumeText, req = null) => {
  const user = await User.findById(userId).lean();
  const existingProfile = await AIStudentProfile.findOne({ user: userId }).lean();
  const applications = await getApplicationsContext(userId);
  const internships = await Internship.find({
    status: { $in: ['active', 'published'] },
  }).lean();

  let pipeline = null;
  const aiUp = await aiClient.isAvailable();

  if (aiUp && resumeText?.length >= 20) {
    pipeline = await aiClient.fullPipeline({
      resumeText,
      internships: internships.map(mapInternshipForAI),
      userData: {
        skills: user?.skills || [],
        course: user?.course,
        university: user?.university,
        academic_year: user?.currentYear,
        semester: user?.semester,
        graduation_year: user?.graduationYear,
        preferredLocation: user?.preferredLocation,
        atsScore: user?.atsScore,
        interests: user?.interests || [],
        ats_history: buildMemoryFromProfile(existingProfile, user).past_ats_scores,
      },
      applications,
      memory: buildMemoryFromProfile(existingProfile, user),
      topK: 15,
    });
  }

  await persistAIProfile(userId, pipeline, user);

  if (req) {
    emitAIUpdate(req, userId, 'ai:analysis:complete', {
      atsScore: pipeline?.ats?.ats_score,
      sectionScores: pipeline?.ats?.section_detail,
      recommendationsCount: pipeline?.recommendations?.length || 0,
      profile: pipeline?.profile,
    });
    emitAIUpdate(req, userId, 'ai:recommendations:updated', {
      recommendations: pipeline?.recommendations || [],
      groups: pipeline?.recommendation_groups,
    });
  }

  return pipeline;
};

// @route GET /api/ai/status
const getAIStatus = asyncHandler(async (req, res) => {
  res.json({ success: true, aiServiceOnline: await aiClient.isAvailable() });
});

// @route GET /api/ai/profile
const getAIProfile = asyncHandler(async (req, res) => {
  const profile = await AIStudentProfile.findOne({ user: req.user.id });
  const resume = await Resume.findOne({ user: req.user.id }).sort({ createdAt: -1 });
  res.json({
    success: true,
    profile,
    hasResume: !!resume,
    latestResumeId: resume?._id,
    rawAnalysis: profile?.rawAnalysis,
  });
});

// @route GET /api/ai/intelligence
const getAIIntelligence = asyncHandler(async (req, res) => {
  const authenticatedUserId = (req.user._id || req.user.id).toString();
  const user = await User.findById(authenticatedUserId).lean();
  const profile = await AIStudentProfile.findOne({ user: authenticatedUserId }).lean();
  // Ownership: always query by authenticated user only
  const resume = await Resume.findOne({ user: authenticatedUserId }).sort({ createdAt: -1 });
  const applications = await getApplicationsContext(authenticatedUserId);
  const internships = await Internship.find({
    status: { $in: ['active', 'published'] },
  }).lean();

  if (!(await aiClient.isAvailable())) {
    res.status(503);
    throw new Error('AI service offline — start backend with npm start');
  }
  if (!resume?.parsedText) {
    res.status(400);
    throw new Error('Upload a resume first');
  }

  const data = await aiClient.getIntelligence({
    resumeText: resume.parsedText,
    internships: internships.map(mapInternshipForAI),
    userData: {
      skills: user?.skills || [],
      course: user?.course,
      university: user?.university,
      academic_year: user?.currentYear,
      semester: user?.semester,
      graduation_year: user?.graduationYear,
      interests: user?.interests || [],
      ats_history: buildMemoryFromProfile(profile, user).past_ats_scores,
    },
    applications,
    memory: buildMemoryFromProfile(profile, user),
    topK: 15,
  });

  await persistAIProfile(authenticatedUserId, data, user);

  // Increment usage AFTER successful analysis (mirrors analyzeResumeAI)
  const { incrementUsage } = require('../middleware/subscriptionMiddleware');
  const isSubscribed = req.resumeAccess?.isSubscribed ?? false;
  await incrementUsage(authenticatedUserId, isSubscribed);

  res.json({
    success: true,
    data: {
      ats: data.ats,
      profile: data.profile,
      recommendations: data.recommendations,
      groups: data.recommendation_groups,
      vectorIndex: data.vector_index,
    },
  });
});

// @route POST /api/ai/analyze
const analyzeResumeAI = asyncHandler(async (req, res) => {
  const { jobDescription } = req.body;
  const authenticatedUserId = (req.user._id || req.user.id).toString();

  // Ownership: always look up resume by the authenticated user only
  const resume = await Resume.findOne({ user: authenticatedUserId }).sort({ createdAt: -1 });
  if (!resume?.parsedText) {
    res.status(400);
    throw new Error('Upload a resume first');
  }

  // Belt-and-suspenders ownership check
  if (resume.user.toString() !== authenticatedUserId) {
    res.status(403);
    throw new Error('You can only analyze your own resume.');
  }

  let analysis;
  let pipeline = null;
  if (await aiClient.isAvailable()) {
    analysis = await aiClient.analyzeATS(resume.parsedText, jobDescription || '');
    pipeline = await runAIPipelineForUser(authenticatedUserId, resume.parsedText, req);
    analysis.recommendations = pipeline?.recommendations;
    analysis.recommendation_groups = pipeline?.recommendation_groups;
    analysis.student_profile = pipeline?.profile;
    analysis.section_wise_scores = pipeline?.ats?.section_wise_scores;
    analysis.why_score_is_low = pipeline?.ats?.why_score_is_low;
    if (!isPresentNumber(analysis.ats_score) && isPresentNumber(pipeline?.ats?.ats_score)) {
      analysis.ats_score = pipeline.ats.ats_score;
    }
  } else {
    const scoreData = calculateATSScore(resume.parsedText);
    analysis = {
      ats_score: scoreData.score,
      match_percentage: scoreData.score,
      breakdown: scoreData.breakdown,
      matched_skills: scoreData.matched,
      missing_skills: scoreData.missing,
      improvement_tips: generateSuggestions(scoreData),
      ai_confidence_score: null, // no AI service — do not fabricate a confidence score
    };
  }

  const pipelineAts = pipeline?.ats?.ats_score;
  const resolvedAts = isPresentNumber(analysis.ats_score)
    ? analysis.ats_score
    : (isPresentNumber(pipelineAts) ? pipelineAts : null);
  if (isPresentNumber(resolvedAts)) {
    resume.atsScore = resolvedAts;
  }
  resume.aiAnalysis = analysis;
  if (pipeline?.ats) {
    Object.assign(resume, buildResumeSyncSet(pipeline));
  }
  // Update analysisTimestamp and push to atsHistory (capped at 10)
  resume.analysisTimestamp = new Date();
  if (!Array.isArray(resume.atsHistory)) resume.atsHistory = [];
  if (isPresentNumber(resolvedAts)) {
    resume.atsHistory.push({
      score: resolvedAts,
      timestamp: new Date(),
      breakdown: resume.breakdown || {},
    });
    if (resume.atsHistory.length > 10) resume.atsHistory.shift();
  }
  await resume.save();

  if (isPresentNumber(resolvedAts)) {
    await User.findByIdAndUpdate(req.user._id, { atsScore: resolvedAts });
  }

  // Sync AIStudentProfile with the resume-sourced score so both sources agree.
  // This runs AFTER resume.save() so the resume document is the authoritative value.
  // We only set latestAtsScore / lastAnalyzedAt / lastResumeId — employabilityScore,
  // internshipReadinessScore, and aiConfidenceScore are managed by buildAIProfileSet.
  if (isPresentNumber(resolvedAts)) {
    await AIStudentProfile.findOneAndUpdate(
      { user: req.user._id },
      {
        $set: {
          latestAtsScore: resolvedAts,
          lastAnalyzedAt: new Date(),
          lastResumeId: resume._id,
        },
      },
      { upsert: true, new: true }
    );
  }

  // Increment usage after successful analysis
  const { incrementUsage } = require('../middleware/subscriptionMiddleware');
  const isSubscribed = req.resumeAccess?.isSubscribed ?? false;
  await incrementUsage(authenticatedUserId, isSubscribed);

  res.json({ success: true, data: { ...analysis, isEstimate: true, disclaimer: 'Based on available profile data' } });
});

// @route GET /api/ai/recommendations
const getAIRecommendations = asyncHandler(async (req, res) => {
  const resume = await Resume.findOne({ user: req.user.id }).sort({ createdAt: -1 });
  const user = await User.findById(req.user.id).lean();
  const applications = await getApplicationsContext(req.user.id);
  const internships = await Internship.find({
    status: { $in: ['active', 'published'] },
  }).lean();

  let result;
  if (await aiClient.isAvailable() && resume?.parsedText) {
    result = await aiClient.getRecommendations({
      resumeText: resume.parsedText,
      internships: internships.map(mapInternshipForAI),
      userData: {
        skills: user.skills,
        course: user.course,
        university: user.university,
        academic_year: user.currentYear,
        semester: user.semester,
        graduation_year: user.graduationYear,
        preferredLocation: user.preferredLocation,
        atsScore: user.atsScore,
      },
      applications,
      topK: parseInt(req.query.limit || '12', 10),
    });
  } else {
    const fallbackSkills = resume?.extractedSkills?.length
      ? resume.extractedSkills
      : user.skills || [];
    const recs = internships
      .map((job) => {
        const jobSkills = job.skills || [];
        const matched = jobSkills.filter((s) =>
          fallbackSkills.some((us) => us.toLowerCase().includes(s.toLowerCase()))
        );
        const pct = jobSkills.length ? (matched.length / jobSkills.length) * 100 : 50;
        return {
          internship_id: job._id,
          title: job.title,
          company: job.organization,
          location: job.location,
          match_percentage: Math.round(pct),
          matched_skills: matched,
          missing_skills: jobSkills.filter((s) => !matched.includes(s)),
          ai_explanation: 'Skill-based match (AI service offline)',
        };
      })
      .sort((a, b) => b.match_percentage - a.match_percentage)
      .slice(0, 12);
    result = { recommendations: recs, count: recs.length };
  }

  const formatted = (result.recommendations || []).map((r) => ({
    id: r.internship_id,
    title: r.title,
    company: r.company || r.organization,
    location: r.location,
    stipend: r.stipend,
    duration: r.duration,
    description: r.description,
    matchScore: r.match_percentage,
    aiCompatibilityScore: r.ai_compatibility_score,
    selectionProbability: r.selection_probability,
    interviewProbability: r.interview_probability,
    hiringConfidence: r.hiring_confidence,
    selectionTier: r.selection_tier,
    matchedSkills: r.matched_skills,
    missingSkills: r.missing_skills,
    partialMatches: r.partial_matches,
    relevantProjects: r.relevant_projects,
    eligibilityStatus: r.eligibility_status,
    eligibilityReasons: r.eligibility_reasons,
    internshipProfile: r.internship_profile,
    matching: r.matching,
    score: r.score,
    scoreBreakdown: r.score_breakdown,
    skillGap: r.skill_gap,
    recommendation: r.recommendation,
    aiConfidenceScore: r.ai_confidence_score,
    atsScore: r.ats_score,
    aiExplanation: r.ai_explanation,
    recommendedImprovements: r.recommended_improvements,
    skillGapCourses: r.skill_gap_courses,
    categoryTags: r.category_tags,
    type: 'Internship',
    postedAt: 'Recently',
  }));

  const mapGroup = (items) =>
    (items || []).map((r) => ({
      id: r.internship_id,
      title: r.title,
      company: r.company,
      matchScore: r.match_percentage,
      selectionProbability: r.selection_probability,
      eligibilityStatus: r.eligibility_status,
      recommendation: r.recommendation,
      scoreBreakdown: r.score_breakdown,
    }));

  res.json({
    success: true,
    count: formatted.length,
    recommendations: formatted,
    groups: {
      bestMatch: mapGroup(result.groups?.best_match),
      highestMatch: mapGroup(result.groups?.highest_match),
      easiestSelection: mapGroup(result.groups?.easiest_selection),
      skillBased: mapGroup(result.groups?.skill_based),
    },
    studentProfile: result.student_profile,
  });
});

// @route POST /api/ai/match/:internshipId
const matchSingleInternship = asyncHandler(async (req, res) => {
  const internship = await Internship.findById(req.params.internshipId);
  if (!internship) {
    res.status(404);
    throw new Error('Internship not found');
  }
  const resume = await Resume.findOne({ user: req.user.id }).sort({ createdAt: -1 });
  if (!resume?.parsedText) {
    res.status(400);
    throw new Error('Upload resume first');
  }

  let data;
  if (await aiClient.isAvailable()) {
    data = await aiClient.matchInternship(
      resume.parsedText,
      mapInternshipForAI(internship.toObject())
    );
  } else {
    const scoreData = calculateATSScore(
      resume.parsedText,
      (internship.skills || []).join(' ')
    );
    data = {
      ats_score: scoreData.score,
      matched_skills: scoreData.matched,
      missing_skills: scoreData.missing,
      breakdown: scoreData.breakdown,
    };
  }

  res.json({ success: true, data, internship: { id: internship._id, title: internship.title } });
});

// @route POST /api/ai/chat
const aiChat = asyncHandler(async (req, res) => {
  const { message } = req.body;
  const user = await User.findById(req.user.id);
  const profile = await AIStudentProfile.findOne({ user: req.user.id });
  const resume = await Resume.findOne({ user: req.user.id }).sort({ createdAt: -1 });

  let data;
  if (await aiClient.isAvailable()) {
    const intelligence = buildCoachIntelligence(profile, resume, user);
    const hasPersistedAts = intelligence?.ats && Object.keys(intelligence.ats).length > 0;
    if (hasPersistedAts) {
      data = await aiClient.chatWithIntelligence(message, intelligence);
    } else if (resume?.parsedText) {
      await runAIPipelineForUser(req.user.id, resume.parsedText);
      const refreshed = await AIStudentProfile.findOne({ user: req.user.id });
      const latestResume = await Resume.findOne({ user: req.user.id }).sort({ createdAt: -1 });
      data = await aiClient.chatWithIntelligence(
        message,
        buildCoachIntelligence(refreshed, latestResume, user)
      );
    } else {
      data = await aiClient.chat(message, {
        ats_score: profile?.latestAtsScore ?? user?.atsScore ?? null,
        employability_score: profile?.employabilityScore ?? null,
        internship_readiness: profile?.internshipReadinessScore ?? null,
        skills: profile?.skillProfile || user?.skills || [],
        career_domain: profile?.careerDomain?.label || profile?.careerDomain || null,
      });
    }
  } else {
    data = {
      reply: 'AI assistant is starting up. Upload your resume and check Recommendations.',
      suggestions: ['Improve my ATS score', 'Find internships'],
    };
  }

  if (profile && message) {
    profile.chatHistory = [
      ...(profile.chatHistory || []).slice(-18),
      { role: 'user', message, at: new Date() },
      { role: 'assistant', message: data.reply, at: new Date() },
    ];
    await profile.save();
  }

  res.json({ success: true, data });
});

// @route GET /api/ai/admin/insights
const getAdminAIInsights = asyncHandler(async (req, res) => {
  if (req.user.role !== 'admin' && req.user.role !== 'super_admin') {
    res.status(403);
    throw new Error('Admin only');
  }

  const [profiles, resumes, internships, applications] = await Promise.all([
    AIStudentProfile.find().lean(),
    Resume.find().sort({ createdAt: -1 }).limit(200).lean(),
    Internship.find().lean(),
    Application.find().lean(),
  ]);

  const skillFreq = {};
  profiles.forEach((p) => {
    (p.skillProfile || []).forEach((s) => {
      skillFreq[s] = (skillFreq[s] || 0) + 1;
    });
  });
  const topSkills = Object.entries(skillFreq)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 15)
    .map(([skill, count]) => ({ skill, count }));

  const avgAts =
    resumes.length > 0
      ? Math.round(resumes.reduce((s, r) => s + (r.atsScore || 0), 0) / resumes.length)
      : 0;

  const domainFreq = {};
  profiles.forEach((p) => {
    const d = p.careerDomain?.domain || 'unknown';
    domainFreq[d] = (domainFreq[d] || 0) + 1;
  });

  const techDemand = {};
  internships.forEach((job) => {
    (job.skills || []).forEach((s) => {
      techDemand[s] = (techDemand[s] || 0) + 1;
    });
  });
  const topTechnologies = Object.entries(techDemand)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([tech, count]) => ({ tech, count }));

  const avgReadiness =
    profiles.length > 0
      ? Math.round(
          profiles.reduce((s, p) => s + (p.internshipReadinessScore || 0), 0) / profiles.length
        )
      : 0;

  const recCount = profiles.reduce(
    (s, p) => s + (p.recommendationHistory?.length || 0),
    0
  );

  res.json({
    success: true,
    insights: {
      totalAIProfiles: profiles.length,
      averageAtsScore: avgAts,
      averageReadinessScore: avgReadiness,
      topDemandedSkills: topSkills,
      topDemandedTechnologies: topTechnologies,
      careerDomainDistribution: domainFreq,
      totalInternships: internships.length,
      totalApplications: applications.length,
      aiRecommendationEvents: recCount,
      hiringTrend: {
        activeInternships: internships.filter((i) =>
          ['active', 'published'].includes(i.status)
        ).length,
        acceptanceRate:
          applications.length > 0
            ? Math.round(
                (applications.filter((a) => a.status === 'Accepted').length /
                  applications.length) *
                  100
              )
            : 0,
      },
      studentPerformance: {
        avgEmployability:
          profiles.length > 0
            ? Math.round(
                profiles.reduce((s, p) => s + (p.employabilityScore || 0), 0) /
                  profiles.length
              )
            : 0,
        improvingProfiles: profiles.filter(
          (p) => p.growthAnalysis?.trend === 'improving'
        ).length,
      },
      topStudents: profiles
        .sort((a, b) => (b.employabilityScore || 0) - (a.employabilityScore || 0))
        .slice(0, 5)
        .map((p) => ({
          userId: p.user,
          employabilityScore: p.employabilityScore,
          readiness: p.internshipReadinessScore,
          domain: p.careerDomain?.label,
          ats: p.latestAtsScore,
        })),
    },
  });
});

// @route GET /api/ai/admin/rank/:internshipId
// @desc Rank candidates for one internship using eligibility-first deterministic scoring
const rankStudentsForInternship = asyncHandler(async (req, res) => {
  if (req.user.role !== 'admin' && req.user.role !== 'super_admin') {
    res.status(403);
    throw new Error('Admin only');
  }
  if (!(await aiClient.isAvailable())) {
    res.status(503);
    throw new Error('AI service offline');
  }

  const internship = await Internship.findById(req.params.internshipId).lean();
  if (!internship) {
    res.status(404);
    throw new Error('Internship not found');
  }

  const resumes = await Resume.find({ parsedText: { $exists: true, $ne: '' } })
    .sort({ createdAt: -1 })
    .limit(500)
    .lean();
  const ranked = [];
  for (const resume of resumes) {
    const user = await User.findById(resume.user).lean();
    if (!user) continue;
    const pipeline = await aiClient.fullPipeline({
      resumeText: resume.parsedText,
      internships: [mapInternshipForAI(internship)],
      userData: {
        skills: user.skills || [],
        course: user.course,
        university: user.university,
        academic_year: user.currentYear,
        preferredLocation: user.preferredLocation,
      },
      applications: [],
      topK: 1,
    });
    const recommendation = pipeline?.recommendations?.[0];
    if (recommendation) {
      ranked.push({
        studentId: user._id,
        studentName: user.name,
        internshipId: internship._id,
        eligibilityStatus: recommendation.eligibility_status,
        eligibilityReasons: recommendation.eligibility_reasons,
        matchPercentage: recommendation.match_percentage,
        score: recommendation.score,
        matching: recommendation.matching,
        recommendation: recommendation.recommendation,
      });
    }
  }

  ranked.sort((a, b) => (
    Number(b.eligibilityStatus === 'eligible') - Number(a.eligibilityStatus === 'eligible')
    || (b.matchPercentage || 0) - (a.matchPercentage || 0)
  ));
  res.json({
    success: true,
    internship: { id: internship._id, title: internship.title },
    count: ranked.length,
    rankings: ranked.map((item, index) => ({ ...item, rank: index + 1 })),
  });
});

// @route POST /api/ai/truth-guard
const checkTruthGuard = asyncHandler(async (req, res) => {
  const { applicationText, profileData } = req.body;
  const data = await aiClient.truthGuard({
    application_text: applicationText || '',
    profile_data: profileData || {},
  });
  res.json({ success: true, data });
});

// @route POST /api/ai/consistency-check
const checkConsistency = asyncHandler(async (req, res) => {
  const { resumeData, applicationText } = req.body;
  const data = await aiClient.consistencyCheck({
    resume_data: resumeData || {},
    application_text: applicationText || '',
  });
  res.json({ success: true, data });
});

// @route POST /api/ai/generate-application
const generateApplication = asyncHandler(async (req, res) => {
  const { internshipId } = req.body;

  if (!internshipId) {
    res.status(400);
    throw new Error('internshipId is required');
  }

  // Load User with profile fields
  const user = await User.findById(req.user.id).select('skills projects experience education');
  
  // Load SkillEvidence for user
  const SkillEvidence = require('../models/SkillEvidence');
  const evidenceDocs = await SkillEvidence.find({ user: req.user.id });

  // Load Internship
  const internship = await Internship.findById(internshipId);
  if (!internship) {
    res.status(404);
    throw new Error('Internship not found');
  }

  // Guard: if user has no skills and SkillEvidence is empty
  const hasSkills = user.skills && user.skills.length > 0;
  const hasEvidence = evidenceDocs && evidenceDocs.length > 0;

  if (!hasSkills && !hasEvidence) {
    res.status(400);
    throw new Error('Please complete your profile with skills before generating an application.');
  }

  // Compose prompt context
  const profileSkills = user.skills || [];
  const evidenceSkills = evidenceDocs.map((e) => ({
    skillName: e.skillName,
    confidenceScore: e.confidenceScore,
  }));

  const context = {
    profileSkills,
    evidenceSkills,
    internshipTitle: internship.title,
    internshipOrg: internship.organization,
    internshipRequiredSkills: internship.requiredSkills || internship.skills || [],
    internshipDescription: internship.description,
    projects: user.projects || [],
    experience: user.experience || [],
  };

  // Call AI service to generate cover letter
  let coverLetter = '';
  let truthGuardIssues = [];

  const instruction = `Generate a professional cover letter using ONLY the provided profile data. Do not fabricate company names, certifications, or experiences not listed. Context: ${JSON.stringify(context)}`;

  if (await aiClient.isAvailable()) {
    try {
      const aiResponse = await aiClient.chat(instruction, context);
      coverLetter = aiResponse.reply || 'Unable to generate cover letter at this time.';

      // Run truthGuard check on result
      const truthGuardResult = await aiClient.truthGuard({
        application_text: coverLetter,
        profile_data: context,
      });
      truthGuardIssues = truthGuardResult?.issues || [];
    } catch (e) {
      console.error('AI generation error:', e);
      coverLetter = 'AI service error. Please try again later.';
    }
  } else {
    // Fallback if AI is offline
    coverLetter = `Dear Hiring Manager,\n\nI am writing to express my interest in the ${internship.title} position at ${internship.organization}.\n\nI have experience with the following skills: ${profileSkills.join(', ')}.\n\nI am eager to contribute and learn.\n\nSincerely,\n${user.name || 'Applicant'}`;
  }

  res.json({
    success: true,
    coverLetter,
    truthGuardIssues,
    isEstimate: true,
    disclaimer: 'Based on available profile data. Always review before submitting.',
  });
});

// @route POST /api/ai/public-chat (no auth required — for public visitors)
const publicChat = asyncHandler(async (req, res) => {
  const { message } = req.body;
  if (!message || !message.trim()) {
    return res.status(400).json({ success: false, message: 'Message is required' });
  }

  let data;
  if (await aiClient.isAvailable()) {
    data = await aiClient.chat(message.trim(), {
      isPublic: true,
      career_domain: 'internship',
      context: 'You are NeoGen AI, a helpful career assistant for students looking for internships. Answer questions about internship search, resume tips, interview preparation, and career guidance. Keep responses concise and helpful.',
    });
  } else {
    // Fallback responses when AI is unavailable
    const fallbacks = {
      default: 'I can help with internship search, resume tips, and career guidance. What would you like to know?',
      resume: 'For a strong resume: keep it to 1 page, highlight relevant skills, use action verbs, and tailor it to each internship.',
      interview: 'Interview tips: research the company, practice common questions, dress professionally, and send a thank-you email after.',
      internship: 'To find internships: use NEO GEN to discover opportunities, network on LinkedIn, and apply early. Sign up for personalized AI recommendations!',
    };
    const msg = message.toLowerCase();
    const reply = msg.includes('resume') ? fallbacks.resume
      : msg.includes('interview') ? fallbacks.interview
      : msg.includes('internship') || msg.includes('job') ? fallbacks.internship
      : fallbacks.default;
    data = { reply };
  }

  res.json({ success: true, data });
});

module.exports = {
  getAIStatus,
  getAIProfile,
  getAIIntelligence,
  analyzeResumeAI,
  getAIRecommendations,
  matchSingleInternship,
  aiChat,
  publicChat,
  getAdminAIInsights,
  rankStudentsForInternship,
  runAIPipelineForUser,
  checkTruthGuard,
  checkConsistency,
  generateApplication,
};
