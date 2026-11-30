import React from 'react';

const ResumePDFRenderer = ({ TemplateComponent, data }) => (
  <div
    id="resume-pdf-offscreen"
    style={{
      position: 'fixed',
      left: '-9999px',
      top: 0,
      width: '210mm',
      visibility: 'hidden',
      pointerEvents: 'none',
      zIndex: -1,
      background: '#fff',
    }}
  >
    <TemplateComponent data={data} />
  </div>
);

export default ResumePDFRenderer;
