const asyncHandler = require('express-async-handler');
const ResumeBuilderData = require('../models/ResumeBuilderData');

// ── Helpers ──────────────────────────────────────────────────────────────────

/** Extract all builder fields from a document as a plain snapshot. */
function snapshotFields(doc) {
  return {
    name:           doc.name,
    title:          doc.title,
    email:          doc.email,
    phone:          doc.phone,
    location:       doc.location,
    linkedin:       doc.linkedin,
    github:         doc.github,
    portfolio:      doc.portfolio,
    photo:          doc.photo,
    summary:        doc.summary,
    experience:     doc.experience,
    internships:    doc.internships,
    education:      doc.education,
    skills:         doc.skills,
    softSkills:     doc.softSkills,
    projects:       doc.projects,
    certifications: doc.certifications,
    achievements:   doc.achievements,
    training:       doc.training,
    positions:      doc.positions,
    languages:      doc.languages,
    volunteering:   doc.volunteering,
    templateId:     doc.templateId,
    isDefault:      doc.isDefault,
  };
}

/** Safe log object — truncates base64 photo. */
function safeLog(doc) {
  return { ...doc, photo: doc.photo ? '[photo]' : '' };
}

// ── GET /api/resume-data — list all resumes for the authenticated user ────────
const getUserResumes = asyncHandler(async (req, res) => {
  const resumes = await ResumeBuilderData.find(
    { userId: req.user._id },
    { photo: 0, versions: 0 }
  ).lean();

  res.json({ success: true, resumes });
});

// ── GET /api/resume-data/:id — get one full resume ───────────────────────────
const getResume = asyncHandler(async (req, res) => {
  const resume = await ResumeBuilderData.findById(req.params.id);
  if (!resume) {
    res.status(404);
    throw new Error('Resume not found');
  }

  if (resume.userId.toString() !== req.user._id.toString()) {
    res.status(403);
    throw new Error('Not authorized');
  }

  res.json({ success: true, resume });
});

// ── POST /api/resume-data — create a new resume ──────────────────────────────
const createResume = asyncHandler(async (req, res) => {
  const {
    name = 'My Resume',
    isDefault = false,
    templateId,
    title, email, phone, location, linkedin, github, portfolio, photo, summary,
    experience, internships, education, skills, softSkills, projects,
    certifications, achievements, training, positions, languages, volunteering,
  } = req.body;

  // Check for duplicate name within this user's resumes
  const existing = await ResumeBuilderData.findOne({ userId: req.user._id, name });
  if (existing) {
    res.status(409);
    throw new Error(`A resume named "${name}" already exists`);
  }

  // If this one will be default, unset all others
  if (isDefault) {
    await ResumeBuilderData.updateMany(
      { userId: req.user._id },
      { $set: { isDefault: false } }
    );
  }

  const resume = await ResumeBuilderData.create({
    userId:         req.user._id,
    name,
    isDefault,
    templateId,
    title,
    email,
    phone,
    location,
    linkedin,
    github,
    portfolio,
    photo,
    summary,
    experience:     experience     || [],
    internships:    internships    || [],
    education:      education      || [],
    skills:         skills         || [],
    softSkills:     softSkills     || [],
    projects:       projects       || [],
    certifications: certifications || [],
    achievements:   achievements   || [],
    training:       training       || [],
    positions:      positions      || [],
    languages:      languages      || [],
    volunteering:   volunteering   || [],
    versions:       [],
  });

  const doc = resume.toObject();
  console.log('[ResumeBuilder] Created:', safeLog(doc));

  res.status(201).json({ success: true, resume });
});

// ── PUT /api/resume-data/:id — partial update with $set ──────────────────────
const updateResume = asyncHandler(async (req, res) => {
  const resume = await ResumeBuilderData.findById(req.params.id);
  if (!resume) {
    res.status(404);
    throw new Error('Resume not found');
  }

  if (resume.userId.toString() !== req.user._id.toString()) {
    res.status(403);
    throw new Error('Not authorized');
  }

  // Push current state to versions before applying update
  const snapshot = { data: snapshotFields(resume.toObject()), savedAt: new Date() };

  // Build $set from only the fields supplied in the request body
  const ALLOWED_FIELDS = [
    'name', 'templateId', 'isDefault',
    'title', 'email', 'phone', 'location', 'linkedin', 'github',
    'portfolio', 'photo', 'summary',
    'experience', 'internships', 'education', 'skills', 'softSkills',
    'projects', 'certifications', 'achievements', 'training', 'positions',
    'languages', 'volunteering',
  ];

  const setPayload = {};
  for (const field of ALLOWED_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(req.body, field)) {
      setPayload[field] = req.body[field];
    }
  }

  // If renaming, guard against duplicate name for this user
  if (setPayload.name && setPayload.name !== resume.name) {
    const clash = await ResumeBuilderData.findOne({
      userId: req.user._id,
      name:   setPayload.name,
      _id:    { $ne: resume._id },
    });
    if (clash) {
      res.status(409);
      throw new Error(`A resume named "${setPayload.name}" already exists`);
    }
  }

  // If setting isDefault, unset all others first
  if (setPayload.isDefault) {
    await ResumeBuilderData.updateMany(
      { userId: req.user._id, _id: { $ne: resume._id } },
      { $set: { isDefault: false } }
    );
  }

  const updated = await ResumeBuilderData.findByIdAndUpdate(
    resume._id,
    {
      $set: setPayload,
      $push: {
        versions: {
          $each:     [snapshot],
          $slice:    -10,         // keep only the last 10 snapshots
        },
      },
    },
    { new: true, runValidators: true }
  );

  const doc = updated.toObject();
  console.log('[ResumeBuilder] Updated:', safeLog(doc));

  res.json({ success: true, resume: updated });
});

// ── DELETE /api/resume-data/:id — hard delete ────────────────────────────────
const deleteResume = asyncHandler(async (req, res) => {
  const { confirmed } = req.body;
  if (!confirmed) {
    res.status(400);
    throw new Error('Deletion must be confirmed (confirmed: true)');
  }

  const resume = await ResumeBuilderData.findById(req.params.id);
  if (!resume) {
    res.status(404);
    throw new Error('Resume not found');
  }

  if (resume.userId.toString() !== req.user._id.toString()) {
    res.status(403);
    throw new Error('Not authorized');
  }

  await resume.deleteOne();

  res.json({ success: true, message: 'Resume deleted' });
});

// ── POST /api/resume-data/:id/duplicate — copy a resume ─────────────────────
const duplicateResume = asyncHandler(async (req, res) => {
  const resume = await ResumeBuilderData.findById(req.params.id);
  if (!resume) {
    res.status(404);
    throw new Error('Resume not found');
  }

  if (resume.userId.toString() !== req.user._id.toString()) {
    res.status(403);
    throw new Error('Not authorized');
  }

  // Build a unique name for the copy
  let copyName = `${resume.name} (Copy)`;
  let attempt  = 1;
  while (await ResumeBuilderData.exists({ userId: req.user._id, name: copyName })) {
    attempt += 1;
    copyName = `${resume.name} (Copy ${attempt})`;
  }

  const copy = await ResumeBuilderData.create({
    userId:         req.user._id,
    name:           copyName,
    isDefault:      false,
    templateId:     resume.templateId,
    title:          resume.title,
    email:          resume.email,
    phone:          resume.phone,
    location:       resume.location,
    linkedin:       resume.linkedin,
    github:         resume.github,
    portfolio:      resume.portfolio,
    photo:          resume.photo,
    summary:        resume.summary,
    experience:     resume.experience,
    internships:    resume.internships,
    education:      resume.education,
    skills:         resume.skills,
    softSkills:     resume.softSkills,
    projects:       resume.projects,
    certifications: resume.certifications,
    achievements:   resume.achievements,
    training:       resume.training,
    positions:      resume.positions,
    languages:      resume.languages,
    volunteering:   resume.volunteering,
    versions:       [],
  });

  const doc = copy.toObject();
  console.log('[ResumeBuilder] Duplicated:', safeLog(doc));

  res.status(201).json({ success: true, resume: copy });
});

// ── PATCH /api/resume-data/:id/default — set as default ─────────────────────
const setDefaultResume = asyncHandler(async (req, res) => {
  const resume = await ResumeBuilderData.findById(req.params.id);
  if (!resume) {
    res.status(404);
    throw new Error('Resume not found');
  }

  if (resume.userId.toString() !== req.user._id.toString()) {
    res.status(403);
    throw new Error('Not authorized');
  }

  // Unset all others, then set this one
  await ResumeBuilderData.updateMany(
    { userId: req.user._id },
    { $set: { isDefault: false } }
  );

  resume.isDefault = true;
  await resume.save();

  res.json({ success: true, resume });
});

// ── GET /api/resume-data/:id/versions — list version history ────────────────
const getVersionHistory = asyncHandler(async (req, res) => {
  const resume = await ResumeBuilderData.findById(req.params.id).select('userId versions');
  if (!resume) {
    res.status(404);
    throw new Error('Resume not found');
  }

  if (resume.userId.toString() !== req.user._id.toString()) {
    res.status(403);
    throw new Error('Not authorized');
  }

  res.json({ success: true, versions: resume.versions });
});

// ── POST /api/resume-data/:id/restore/:versionIndex — restore a version ──────
const restoreVersion = asyncHandler(async (req, res) => {
  const resume = await ResumeBuilderData.findById(req.params.id);
  if (!resume) {
    res.status(404);
    throw new Error('Resume not found');
  }

  if (resume.userId.toString() !== req.user._id.toString()) {
    res.status(403);
    throw new Error('Not authorized');
  }

  const idx = parseInt(req.params.versionIndex, 10);
  if (isNaN(idx) || idx < 0 || idx >= resume.versions.length) {
    res.status(400);
    throw new Error('Invalid version index');
  }

  const versionData = resume.versions[idx].data;

  // Push current state to versions before restoring
  const snapshot = { data: snapshotFields(resume.toObject()), savedAt: new Date() };

  const BUILDER_FIELDS = [
    'name', 'templateId', 'isDefault',
    'title', 'email', 'phone', 'location', 'linkedin', 'github',
    'portfolio', 'photo', 'summary',
    'experience', 'internships', 'education', 'skills', 'softSkills',
    'projects', 'certifications', 'achievements', 'training', 'positions',
    'languages', 'volunteering',
  ];

  const restorePayload = {};
  for (const field of BUILDER_FIELDS) {
    if (versionData[field] !== undefined) {
      restorePayload[field] = versionData[field];
    }
  }

  const updated = await ResumeBuilderData.findByIdAndUpdate(
    resume._id,
    {
      $set: restorePayload,
      $push: {
        versions: {
          $each:  [snapshot],
          $slice: -10,
        },
      },
    },
    { new: true, runValidators: true }
  );

  const doc = updated.toObject();
  console.log('[ResumeBuilder] Restored version', idx, ':', safeLog(doc));

  res.json({ success: true, resume: updated });
});

module.exports = {
  getUserResumes,
  getResume,
  createResume,
  updateResume,
  deleteResume,
  duplicateResume,
  setDefaultResume,
  getVersionHistory,
  restoreVersion,
};
