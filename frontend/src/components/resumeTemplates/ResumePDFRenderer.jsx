import React from 'react';

/**
 * ResumePDFRenderer
 *
 * Renders the template at a fixed 210mm width, completely off-screen.
 * Uses opacity:0 instead of visibility:hidden so @media print can reveal it
 * without visibility cascade issues on child elements.
 *
 * During print, #resume-pdf-offscreen becomes position:static, opacity:1,
 * and all children are visible via the print stylesheet.
 */
const ResumePDFRenderer = ({ TemplateComponent, data }) => (
  <div
    id="resume-pdf-offscreen"
    aria-hidden="true"
    style={{
      position: 'fixed',
      left: '-9999px',
      top: 0,
      width: '210mm',
      minWidth: '210mm',
      opacity: 0,
      pointerEvents: 'none',
      zIndex: -1,
      background: '#fff',
      overflow: 'hidden',
    }}
  >
    <TemplateComponent data={data} />
  </div>
);

export default ResumePDFRenderer;
