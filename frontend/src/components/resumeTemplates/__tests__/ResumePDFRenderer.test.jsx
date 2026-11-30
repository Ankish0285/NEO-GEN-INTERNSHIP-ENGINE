import React from 'react';
import { describe, test, expect } from 'vitest';
import { render } from '@testing-library/react';
import ResumePDFRenderer from '../ResumePDFRenderer';
import TemplateModernATS from '../TemplateModernATS';

const testData = {
  name: 'Test User',
  title: 'Engineer',
  email: 'test@test.com',
  skills: [],
  experience: [],
  internships: [],
  education: [],
  softSkills: [],
  projects: [],
  certifications: [],
  achievements: [],
  training: [],
  positions: [],
  languages: [],
  volunteering: [],
};

describe('ResumePDFRenderer', () => {
  test('mounts #resume-pdf-offscreen in the DOM', () => {
    render(
      <ResumePDFRenderer TemplateComponent={TemplateModernATS} data={testData} />
    );
    expect(document.getElementById('resume-pdf-offscreen')).not.toBeNull();
  });

  test('off-screen element contains the candidate name', () => {
    render(
      <ResumePDFRenderer TemplateComponent={TemplateModernATS} data={testData} />
    );
    const el = document.getElementById('resume-pdf-offscreen');
    expect(el.textContent).toContain('Test User');
  });
});
