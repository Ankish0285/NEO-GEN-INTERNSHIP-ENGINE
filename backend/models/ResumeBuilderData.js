const mongoose = require('mongoose');

const resumeBuilderDataSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    name: {
      type: String,
      default: 'My Resume',
    },
    isDefault: {
      type: Boolean,
      default: false,
    },
    templateId: {
      type: String,
    },

    // Personal info
    title:     { type: String },
    email:     { type: String },
    phone:     { type: String },
    location:  { type: String },
    linkedin:  { type: String },
    github:    { type: String },
    portfolio: { type: String },
    photo:     { type: String },
    summary:   { type: String },

    // Array sections — stored as Mixed to support any section shape
    experience:     { type: [mongoose.Schema.Types.Mixed], default: [] },
    internships:    { type: [mongoose.Schema.Types.Mixed], default: [] },
    education:      { type: [mongoose.Schema.Types.Mixed], default: [] },
    skills:         { type: [mongoose.Schema.Types.Mixed], default: [] },
    softSkills:     { type: [mongoose.Schema.Types.Mixed], default: [] },
    projects:       { type: [mongoose.Schema.Types.Mixed], default: [] },
    certifications: { type: [mongoose.Schema.Types.Mixed], default: [] },
    achievements:   { type: [mongoose.Schema.Types.Mixed], default: [] },
    training:       { type: [mongoose.Schema.Types.Mixed], default: [] },
    positions:      { type: [mongoose.Schema.Types.Mixed], default: [] },
    languages:      { type: [mongoose.Schema.Types.Mixed], default: [] },
    volunteering:   { type: [mongoose.Schema.Types.Mixed], default: [] },

    // Version history — last 10 snapshots
    versions: [
      {
        data:    { type: mongoose.Schema.Types.Mixed },
        savedAt: { type: Date },
      },
    ],
  },
  { timestamps: true }
);

// Compound unique index: one resume name per user
resumeBuilderDataSchema.index({ userId: 1, name: 1 }, { unique: true });

module.exports = mongoose.model('ResumeBuilderData', resumeBuilderDataSchema);
