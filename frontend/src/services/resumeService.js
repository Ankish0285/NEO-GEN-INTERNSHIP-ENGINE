import { api } from './api';

const resumeService = {
    /**
     * Upload resume for ATS analysis
     * @param {File} file - Resume file (PDF, DOC, DOCX)
     * @param {string} [jobDescription] - Optional job description for better analysis
     * @returns {Promise<Object>} Analysis result with score and recommendations
     */
    uploadResume: async (file, jobDescription = '') => {
        try {
            const formData = new FormData();
            formData.append('resume', file);
            if (jobDescription) {
                formData.append('jobDescription', jobDescription);
            }

            const data = await api.post('/resume/upload', formData, {
                headers: {
                    'Content-Type': 'multipart/form-data'
                }
            });

            return data;
        } catch (error) {
            throw error;
        }
    },

    /**
     * Get latest resume score and analysis
     * @returns {Promise<Object>} Resume analysis data
     */
    getResumeScore: async () => {
        try {
            return await api.get('/resume/score');
        } catch (error) {
            throw error;
        }
    },

    /**
     * Get ATS-based internship recommendations
     * @returns {Promise<Object>} List of recommended internships with match scores
     */
    getRecommendations: async () => {
        try {
            return await api.get('/resume/recommendations');
        } catch (error) {
            throw error;
        }
    },

    /**
     * Delete resume
     * @param {string} resumeId - Resume ID
     * @returns {Promise<Object>} Success message
     */
    deleteResume: async (resumeId) => {
        try {
            return await api.delete(`/resume/${resumeId}`);
        } catch (error) {
            throw error;
        }
    }
};

/**
 * Resume Builder Data — wraps /api/resume-data endpoints
 */
export const builderData = {
    /** GET /api/resume-data — returns all resumes for the authenticated user */
    getAll: () => api.get('/resume-data'),

    /** GET /api/resume-data/:id — returns one full resume document */
    getOne: (id) => api.get('/resume-data/' + id),

    /** POST /api/resume-data — creates a new resume */
    create: (payload) => api.post('/resume-data', payload),

    /** PUT /api/resume-data/:id — partial update via $set */
    update: (id, payload) => api.put('/resume-data/' + id, payload),

    /** DELETE /api/resume-data/:id — hard delete (confirmed sent in request body) */
    remove: (id) => api.delete('/resume-data/' + id, { data: { confirmed: true } }),

    /** POST /api/resume-data/:id/duplicate — copies resume, appends ' (Copy)' */
    duplicate: (id) => api.post('/resume-data/' + id + '/duplicate'),

    /** PATCH /api/resume-data/:id/default — marks resume as default */
    setDefault: (id) => api.patch('/resume-data/' + id + '/default'),

    /** GET /api/resume-data/:id/versions — returns version history */
    getVersions: (id) => api.get('/resume-data/' + id + '/versions'),

    /** POST /api/resume-data/:id/restore/:idx — restores a previous version */
    restore: (id, idx) => api.post('/resume-data/' + id + '/restore/' + idx),
};

export default resumeService;
