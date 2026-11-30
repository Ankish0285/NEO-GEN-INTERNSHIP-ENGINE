/**
 * ResumeBuilder — /resume-builder/:templateId
 *
 * Print architecture (portal-free, race-condition-free):
 *  - The TemplateComponent is rendered ONCE in the live-preview panel,
 *    always in the DOM, never display:none.
 *  - The preview wrapper carries id="resume-preview-printable".
 *  - @media print CSS (injected once into <head>) hides every body child
 *    EXCEPT #resume-preview-printable.
 *  - window.print() is called only after fonts + images are confirmed loaded.
 *  - No hidden portals, no display toggling, no async DOM races.
 */

import React, { useEffect, useState, useRef, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
  ArrowLeft, Download, Loader2, Plus, Trash2, Crown, Lock, ChevronDown, ChevronUp, Copy,
} from 'lucide-react';
import { toast } from 'react-hot-toast';
import { api } from '../services/api';
import { builderData as resumeBuilderData } from '../services/resumeService';
import { getTemplateById } from '../data/resumeTemplates';
import { TEMPLATE_MAP } from '../components/resumeTemplates/index';
import ResumePDFRenderer from '../components/resumeTemplates/ResumePDFRenderer';
import { SubscriptionProvider } from '../context/SubscriptionContext';
import UpgradeModal from '../components/ui/UpgradeModal';
import Navbar from '../components/Navbar';

/* ─────────────────────────────────────────────────────────────────────────────
   PRINT STYLES — injected once into <head>.
   Key principle: hide everything except #resume-preview-printable.
   The element is ALWAYS in the DOM and always visible — no toggling needed.
───────────────────────────────────────────────────────────────────────────── */
const PRINT_STYLE_ID = 'resume-print-style-v5';

function ensurePrintStyles() {
  // Always remove old style and re-inject to avoid stale cache
  const existing = document.getElementById(PRINT_STYLE_ID);
  if (existing) existing.remove();
  const style = document.createElement('style');
  style.id = PRINT_STYLE_ID;
  style.textContent = `
    @media print {
      @page {
        size: A4 portrait;
        margin: 10mm 12mm 10mm 12mm;
      }

      *, *::before, *::after {
        -webkit-print-color-adjust: exact !important;
        print-color-adjust: exact !important;
        color-adjust: exact !important;
      }

      html, body {
        margin: 0 !important;
        padding: 0 !important;
        background: #fff !important;
        width: 100% !important;
        height: auto !important;
      }

      /* Step 1: hide everything */
      body > * {
        display: none !important;
      }

      /* Step 2: show only the page root */
      body > #resume-page-root {
        display: block !important;
      }

      /* Step 3: inside page root, hide layout elements */
      #resume-page-root > * {
        display: none !important;
      }

      /* Step 4: show ONLY the offscreen PDF element */
      #resume-pdf-offscreen {
        display: block !important;
        position: static !important;
        left: auto !important;
        top: auto !important;
        width: 100% !important;
        min-width: unset !important;
        height: auto !important;
        min-height: unset !important;
        overflow: visible !important;
        opacity: 1 !important;
        visibility: visible !important;
        pointer-events: auto !important;
        z-index: auto !important;
        transform: none !important;
        clip: auto !important;
        clip-path: none !important;
        background: #fff !important;
        padding: 0 !important;
        margin: 0 !important;
      }

      /* Step 5: make all children inside visible */
      #resume-pdf-offscreen,
      #resume-pdf-offscreen * {
        visibility: visible !important;
        opacity: 1 !important;
        overflow: visible !important;
      }

      /* Step 6: clean up template wrapper */
      #resume-print-root {
        width: 100% !important;
        margin: 0 !important;
        padding: 0 !important;
        box-shadow: none !important;
        border-radius: 0 !important;
        overflow: visible !important;
      }

      img {
        max-width: 100% !important;
        page-break-inside: avoid !important;
      }
    }
  `;
  document.head.appendChild(style);
}

/* ─────────────────────────────────────────────────────────────────────────────
   Small reusable form field
───────────────────────────────────────────────────────────────────────────── */
const F = ({ label, value, onChange, multiline = false, placeholder = '' }) => (
  <div style={{ marginBottom: '10px' }}>
    <label style={{
      display: 'block', fontSize: '10px', fontWeight: '700', color: '#6b7280',
      marginBottom: '3px', textTransform: 'uppercase', letterSpacing: '0.05em',
    }}>
      {label}
    </label>
    {multiline
      ? <textarea rows={3} value={value || ''} onChange={onChange} placeholder={placeholder}
          style={{ width: '100%', padding: '7px 10px', border: '1px solid #e5e7eb', borderRadius: '6px', fontSize: '12px', resize: 'vertical', fontFamily: 'inherit', outline: 'none', boxSizing: 'border-box', color: '#111' }} />
      : <input type="text" value={value || ''} onChange={onChange} placeholder={placeholder}
          style={{ width: '100%', padding: '7px 10px', border: '1px solid #e5e7eb', borderRadius: '6px', fontSize: '12px', outline: 'none', boxSizing: 'border-box', color: '#111' }} />
    }
  </div>
);

/* ─────────────────────────────────────────────────────────────────────────────
   Collapsible section card used for every repeatable item in the form
───────────────────────────────────────────────────────────────────────────── */
const ItemCard = ({ title, onRemove, children }) => {
  const [open, setOpen] = useState(true);
  return (
    <div style={{ background: '#f9fafb', border: '1px solid #e5e7eb', borderRadius: '8px', marginBottom: '10px', overflow: 'hidden' }}>
      <div style={{ display: 'flex', alignItems: 'center', padding: '8px 10px', cursor: 'pointer', userSelect: 'none' }}
        onClick={() => setOpen(o => !o)}>
        <span style={{ flex: 1, fontSize: '12px', fontWeight: '700', color: '#374151', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {title || '(untitled)'}
        </span>
        <button onClick={e => { e.stopPropagation(); onRemove(); }}
          style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#ef4444', padding: '0 6px', display: 'flex' }}>
          <Trash2 size={13} />
        </button>
        {open ? <ChevronUp size={13} color="#9ca3af" /> : <ChevronDown size={13} color="#9ca3af" />}
      </div>
      {open && <div style={{ padding: '4px 10px 10px' }}>{children}</div>}
    </div>
  );
};

/* ─────────────────────────────────────────────────────────────────────────────
   Add-item button
───────────────────────────────────────────────────────────────────────────── */
const AddBtn = ({ label, onClick }) => (
  <button onClick={onClick}
    style={{ display: 'flex', alignItems: 'center', gap: '5px', color: '#FF9933', fontWeight: '700', fontSize: '12px', background: 'none', border: '1.5px dashed #FF9933', borderRadius: '6px', cursor: 'pointer', padding: '6px 12px', width: '100%', justifyContent: 'center', marginTop: '4px' }}>
    <Plus size={13} /> {label}
  </button>
);

/* ─────────────────────────────────────────────────────────────────────────────
   MAIN COMPONENT
───────────────────────────────────────────────────────────────────────────── */
const ResumeBuilderInner = () => {
  const { templateId } = useParams();
  const navigate = useNavigate();
  const templateMeta = getTemplateById(templateId);
  const TemplateComponent = TEMPLATE_MAP[templateId];

  const [accessLoading, setAccessLoading] = useState(true);
  const [accessDenied,  setAccessDenied]  = useState(false);
  const [showUpgrade,   setShowUpgrade]   = useState(false);
  const [profileLoading, setProfileLoading] = useState(true);
  const [activeTab, setActiveTab] = useState('basics');
  const [printing, setPrinting] = useState(false);

  /* ── Multi-resume state ── */
  const [resumeId,      setResumeId]      = useState(null);
  const [resumeLoading, setResumeLoading] = useState(true);
  const [allResumes,    setAllResumes]    = useState([]);
  const [resumeName,    setResumeName]    = useState('My Resume');

  /* ── Auto-save state ── */
  const [saveStatus, setSaveStatus] = useState('idle');
  const [lastSaved,  setLastSaved]  = useState(null);
  const saveTimerRef = useRef(null);
  const savingRef    = useRef(false);

  /* ── Selector dropdown state ── */
  const [selectorOpen,   setSelectorOpen]   = useState(false);
  const [renamingId,     setRenamingId]     = useState(null);
  const [renameValue,    setRenameValue]    = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const selectorRef = useRef(null);

  /* ── Full resume data state ── */
  const [resumeData, setResumeData] = useState({
    /* basics */
    name: '', title: '', email: '', phone: '', location: '',
    linkedin: '', github: '', portfolio: '',
    photo: '', summary: '',
    /* arrays */
    experience:     [],
    internships:    [],
    education:      [],
    skills:         [],   // flat array of strings
    softSkills:     [],
    projects:       [],
    certifications: [],
    achievements:   [],
    training:       [],
    positions:      [],
    languages:      [],
    volunteering:   [],
  });

  /* ── 1. Access check ── */
  useEffect(() => {
    if (!templateMeta || !TemplateComponent) return;
    (async () => {
      try {
        await api.get(`/resume-templates/access/${templateId}`);
      } catch (err) {
        const status = err?.status ?? err?.response?.status;
        if (status === 403) { setAccessDenied(true); setShowUpgrade(true); }
        else if (status === 401) { navigate('/login'); return; }
      } finally { setAccessLoading(false); }
    })();
  }, [templateId, templateMeta, TemplateComponent, navigate]);

  /* ── 2. Pre-populate from profile ── */
  useEffect(() => {
    (async () => {
      try {
        const p = await api.get('/profile/me');
        setResumeData(prev => ({
          ...prev,
          name:     p.name     || '',
          email:    p.email    || '',
          phone:    p.phone    || '',
          location: p.university || '',
          skills:   Array.isArray(p.skills) ? p.skills : [],
          experience: Array.isArray(p.experience)
            ? p.experience.map(e => ({
                title: e.title || '', company: e.company || '',
                type: '', location: '', startDate: '', endDate: '',
                current: false, description: e.description || '',
              }))
            : [],
          projects: Array.isArray(p.projects)
            ? p.projects.map(pr => ({
                name: pr.title || '', type: '', role: '',
                description: pr.description || '', techStack: '',
                github: pr.link || '', demo: '',
                startDate: '', endDate: '',
              }))
            : [],
        }));
      } catch { /* non-fatal */ }
      finally { setProfileLoading(false); }
    })();
  }, []);

  /* ── 3. Load saved resume from /api/resume-data on mount ── */
  useEffect(() => {
    (async () => {
      try {
        const resumes = await resumeBuilderData.getAll();
        const list = Array.isArray(resumes) ? resumes : (resumes?.resumes || []);
        if (list.length > 0) {
          const defaultResume = list.find(r => r.isDefault)
            || list.slice().sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt))[0];
          if (defaultResume) {
            const { _id, name: rName, isDefault: _id2, userId, createdAt, updatedAt, __v, versions, ...fields } = defaultResume;
            setResumeData(prev => ({ ...prev, ...fields }));
            setResumeId(_id);
            setResumeName(rName || 'My Resume');
          }
          setAllResumes(list);
        }
      } catch { /* non-fatal — start with empty form */ }
      finally { setResumeLoading(false); }
    })();
  }, []);

  /* ── 4. Debounced auto-save (2000ms) ── */
  useEffect(() => {
    if (resumeLoading || profileLoading || accessDenied) return;
    clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(async () => {
      if (savingRef.current) return;
      savingRef.current = true;
      setSaveStatus('saving');
      try {
        const { photo, ...rest } = resumeData;
        console.log('[AutoSave] payload (photo omitted):', { ...rest, photo: photo ? '[photo omitted]' : '' });
        const payload = { ...resumeData, name: resumeName, templateId, isDefault: true };
        let result;
        if (resumeId) {
          result = await resumeBuilderData.update(resumeId, payload);
        } else {
          result = await resumeBuilderData.create(payload);
          setResumeId(result._id || result.resume?._id);
          setAllResumes(prev => {
            const newDoc = result.resume || result;
            return [...prev.filter(r => r._id !== newDoc._id), newDoc];
          });
        }
        // Refresh allResumes entry
        if (resumeId) {
          setAllResumes(prev => prev.map(r =>
            r._id === resumeId ? { ...r, name: resumeName, updatedAt: new Date().toISOString() } : r
          ));
        }
        setSaveStatus('saved');
        setLastSaved(new Date());
      } catch {
        setSaveStatus('error');
      } finally {
        savingRef.current = false;
      }
    }, 2000);
    return () => clearTimeout(saveTimerRef.current);
  }, [resumeData, resumeName]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ── Close selector on outside click ── */
  useEffect(() => {
    const handler = (e) => {
      if (selectorRef.current && !selectorRef.current.contains(e.target)) {
        setSelectorOpen(false);
        setRenamingId(null);
        setConfirmDeleteId(null);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  /* ── 3. Print / PDF — portal-free ── */
  const handlePrint = async () => {
    if (printing) return;
    setPrinting(true);

    /* guard: still loading */
    if (profileLoading || resumeLoading) {
      setPrinting(false);
      toast.error('Still loading your data, please wait.', { id: 'resume-loading' });
      return;
    }

    /* backend gate */
    try {
      await api.post('/resume-templates/validate-use', { templateId });
    } catch (err) {
      setPrinting(false);
      const status = err?.status ?? err?.response?.status;
      if (status === 403) { setAccessDenied(true); setShowUpgrade(true); }
      else toast.error('Unable to generate resume. Please try again.');
      return;
    }

    /* inject print CSS — kept for browser print fallback */
    ensurePrintStyles();

    /* find the off-screen PDF element */
    const pdfRoot = document.getElementById('resume-pdf-offscreen');
    if (!pdfRoot) {
      setPrinting(false);
      toast.error('Resume PDF element not found. Please refresh and try again.');
      console.error('[ResumeBuilder] #resume-pdf-offscreen not found in DOM');
      return;
    }

    /* data-based empty check — no DOM dimension games */
    const hasContent = resumeData.name?.trim()
      || resumeData.email?.trim()
      || resumeData.summary?.trim()
      || resumeData.experience?.length > 0
      || resumeData.education?.length > 0
      || resumeData.skills?.length > 0;
    if (!hasContent) {
      setPrinting(false);
      toast.error('Please fill in at least your name or one resume section.', { id: 'resume-empty-check' });
      return;
    }

    /* ── Make the offscreen element temporarily visible for capture ── */
    const prevStyle = {
      position: pdfRoot.style.position,
      left:     pdfRoot.style.left,
      top:      pdfRoot.style.top,
      opacity:  pdfRoot.style.opacity,
      overflow: pdfRoot.style.overflow,
      zIndex:   pdfRoot.style.zIndex,
      width:    pdfRoot.style.width,
    };
    pdfRoot.style.position = 'absolute';
    pdfRoot.style.left     = '-9999px';
    pdfRoot.style.top      = '0px';
    pdfRoot.style.opacity  = '1';
    pdfRoot.style.overflow = 'visible';
    pdfRoot.style.zIndex   = '-1';
    pdfRoot.style.width    = '794px'; /* A4 at 96dpi */

    /* wait for all images to load */
    const images = Array.from(pdfRoot.querySelectorAll('img'));
    if (images.length > 0) {
      await Promise.all(images.map(img =>
        img.complete
          ? Promise.resolve()
          : new Promise(res => { img.onload = res; img.onerror = res; })
      ));
    }

    /* wait for fonts */
    try { await document.fonts.ready; } catch { /* ignore */ }

    /* two rAFs so layout fully reflows at new width */
    await new Promise(res => requestAnimationFrame(() => requestAnimationFrame(res)));

    /* inject page-break-inside: avoid on all section blocks before capture */
    const avoidBreakEls = Array.from(pdfRoot.querySelectorAll('div, p, li, h1, h2, h3, h4'));
    const prevBreakStyles = avoidBreakEls.map(el => ({
      el,
      pageBreakInside: el.style.pageBreakInside,
      breakInside: el.style.breakInside,
    }));
    avoidBreakEls.forEach(el => {
      el.style.pageBreakInside = 'avoid';
      el.style.breakInside = 'avoid';
    });
    await new Promise(res => requestAnimationFrame(res));

    try {
      const { default: html2canvas } = await import('html2canvas');
      const { jsPDF } = await import('jspdf');

      const canvas = await html2canvas(pdfRoot, {
        scale: 2,
        useCORS: true,
        allowTaint: true,
        backgroundColor: '#ffffff',
        logging: false,
        width: pdfRoot.scrollWidth,
        height: pdfRoot.scrollHeight,
        windowWidth: pdfRoot.scrollWidth,
        windowHeight: pdfRoot.scrollHeight,
      });

      /* A4 dimensions in mm */
      const A4_W = 210;
      const A4_H = 297;

      const imgW = canvas.width;   /* pixels at scale:2 */
      const imgH = canvas.height;

      /* px per mm at canvas scale */
      const pxPerMm = imgW / A4_W;
      /* A4 page height in canvas pixels */
      const pageHeightPx = A4_H * pxPerMm;

      /* ── Smart page-break detection ──────────────────────────────
         Find all block-level children of the resume root.
         For each one, record its top/bottom in canvas-pixel space.
         When a page boundary would cut through a block, push the
         break to just BEFORE that block starts (never mid-block).
      ─────────────────────────────────────────────────────────── */
      const rootRect = pdfRoot.getBoundingClientRect();
      /* scale factor: canvas px per screen px */
      const screenToPx = canvas.width / rootRect.width;

      /* Collect all leaf-ish blocks (sections and their direct children) */
      const blockEls = Array.from(
        pdfRoot.querySelectorAll(
          '[style*="margin-bottom"], h1, h2, h3, p, .resume-section, div > div'
        )
      ).filter(el => {
        const r = el.getBoundingClientRect();
        return r.height > 0 && r.height < rootRect.height * 0.8;
      });

      /* Build sorted list of block boundaries in canvas-px */
      const blockBounds = blockEls.map(el => {
        const r = el.getBoundingClientRect();
        return {
          top:    (r.top    - rootRect.top)  * screenToPx,
          bottom: (r.bottom - rootRect.top) * screenToPx,
        };
      }).sort((a, b) => a.top - b.top);

      /* Generate smart page-break positions */
      const pageBreaks = [0]; /* start of first page (canvas px) */
      let pageStart = 0;

      while (pageStart < imgH) {
        const idealEnd = pageStart + pageHeightPx;
        if (idealEnd >= imgH) break; /* last (partial) page */

        /* Find a block whose top is just AT or just BEFORE idealEnd —
           try to break BEFORE this block so it starts fresh on next page.
           Search backward from idealEnd to find the nearest safe break. */
        let breakAt = idealEnd;

        /* Look for any block that straddles idealEnd */
        for (const b of blockBounds) {
          if (b.top < idealEnd && b.bottom > idealEnd) {
            /* This block is split — break BEFORE it */
            breakAt = Math.max(b.top - 4 * screenToPx, pageStart + pageHeightPx * 0.5);
            break;
          }
        }

        pageBreaks.push(breakAt);
        pageStart = breakAt;
      }
      pageBreaks.push(imgH); /* end sentinel */

      const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });

      for (let i = 0; i < pageBreaks.length - 1; i++) {
        if (i > 0) pdf.addPage();

        const srcY = pageBreaks[i];
        const srcH = pageBreaks[i + 1] - srcY;
        if (srcH <= 0) continue;

        const sliceCanvas = document.createElement('canvas');
        sliceCanvas.width  = imgW;
        sliceCanvas.height = Math.ceil(srcH);
        const ctx = sliceCanvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, sliceCanvas.width, sliceCanvas.height);
        ctx.drawImage(canvas, 0, srcY, imgW, srcH, 0, 0, imgW, srcH);

        const sliceData = sliceCanvas.toDataURL('image/jpeg', 0.95);
        /* Height in mm: preserve aspect ratio */
        const sliceHmm = (srcH / pxPerMm);
        pdf.addImage(sliceData, 'JPEG', 0, 0, A4_W, sliceHmm);
      }

      const filename = `${(resumeData.name || 'Resume').replace(/\s+/g, '_')}_Resume.pdf`;
      pdf.save(filename);
      toast.success('Resume downloaded!', { id: 'resume-download-ok' });

    } catch (exportErr) {
      console.error('[ResumeBuilder] PDF export failed:', exportErr);
      toast.error('PDF generation failed. Please try again.');
    }

    /* restore offscreen styles */
    Object.assign(pdfRoot.style, prevStyle);
    /* restore page-break-inside styles */
    prevBreakStyles.forEach(({ el, pageBreakInside, breakInside }) => {
      el.style.pageBreakInside = pageBreakInside;
      el.style.breakInside = breakInside;
    });
    setPrinting(false);
  };

  /* ── save immediately (used by Retry button) ── */
  const saveNow = useCallback(async () => {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaveStatus('saving');
    try {
      const { photo, ...rest } = resumeData;
      console.log('[SaveNow] payload (photo omitted):', { ...rest, photo: photo ? '[photo omitted]' : '' });
      const payload = { ...resumeData, name: resumeName, templateId, isDefault: true };
      let result;
      if (resumeId) {
        await resumeBuilderData.update(resumeId, payload);
        setAllResumes(prev => prev.map(r =>
          r._id === resumeId ? { ...r, name: resumeName, updatedAt: new Date().toISOString() } : r
        ));
      } else {
        result = await resumeBuilderData.create(payload);
        const newId = result._id || result.resume?._id;
        setResumeId(newId);
        const newDoc = result.resume || result;
        setAllResumes(prev => [...prev.filter(r => r._id !== newDoc._id), newDoc]);
      }
      setSaveStatus('saved');
      setLastSaved(new Date());
    } catch {
      setSaveStatus('error');
    } finally {
      savingRef.current = false;
    }
  }, [resumeData, resumeId, resumeName, templateId]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ── Selector helpers ── */
  const EMPTY_RESUME_DATA = {
    name: '', title: '', email: '', phone: '', location: '',
    linkedin: '', github: '', portfolio: '',
    photo: '', summary: '',
    experience: [], internships: [], education: [], skills: [],
    softSkills: [], projects: [], certifications: [], achievements: [],
    training: [], positions: [], languages: [], volunteering: [],
  };

  const switchToResume = useCallback(async (resume) => {
    try {
      const response = await resumeBuilderData.getOne(resume._id);
      const full = response?.resume || response;
      const { _id, name: rName, userId, createdAt, updatedAt, __v, versions, ...fields } = full;
      setResumeData({ ...EMPTY_RESUME_DATA, ...fields });
      setResumeId(_id);
      setResumeName(rName || 'My Resume');
      setSaveStatus('idle');
    } catch {
      toast.error('Failed to load resume.');
    }
    setSelectorOpen(false);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const handleDuplicate = useCallback(async (id, e) => {
    e.stopPropagation();
    try {
      const result = await resumeBuilderData.duplicate(id);
      const newDoc = result.resume || result;
      const refreshed = await resumeBuilderData.getAll();
      const list = Array.isArray(refreshed) ? refreshed : (refreshed?.resumes || []);
      setAllResumes(list);
      await switchToResume(newDoc);
      toast.success('Resume duplicated', { id: 'dup-ok' });
    } catch {
      toast.error('Duplicate failed.');
    }
  }, [switchToResume]);

  const handleDelete = useCallback(async (id, e) => {
    e.stopPropagation();
    try {
      await resumeBuilderData.remove(id);
      const refreshed = await resumeBuilderData.getAll();
      const list = Array.isArray(refreshed) ? refreshed : (refreshed?.resumes || []);
      setAllResumes(list);
      setConfirmDeleteId(null);
      if (id === resumeId) {
        if (list.length > 0) {
          await switchToResume(list[0]);
        } else {
          setResumeData(EMPTY_RESUME_DATA);
          setResumeId(null);
          setResumeName('My Resume');
          setSaveStatus('idle');
        }
      }
      toast.success('Resume deleted', { id: 'del-ok' });
    } catch {
      toast.error('Delete failed', { id: 'del-err' });
    }
  }, [resumeId, switchToResume]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleRenameSubmit = useCallback(async (id) => {
    const newName = renameValue.trim();
    if (!newName) { setRenamingId(null); return; }
    try {
      await resumeBuilderData.update(id, { name: newName });
      setAllResumes(prev => prev.map(r => r._id === id ? { ...r, name: newName } : r));
      if (id === resumeId) setResumeName(newName);
    } catch {
      toast.error('Rename failed.');
    }
    setRenamingId(null);
  }, [renameValue, resumeId]);

  /* ── array helpers ── */
  const add    = (key, blank) => setResumeData(d => ({ ...d, [key]: [...d[key], blank] }));
  const update = (key, i, patch) => setResumeData(d => ({
    ...d, [key]: d[key].map((it, idx) => idx === i ? { ...it, ...patch } : it),
  }));
  const remove = (key, i) => setResumeData(d => ({ ...d, [key]: d[key].filter((_, idx) => idx !== i) }));
  const set    = k => e => setResumeData(d => ({ ...d, [k]: e.target.value }));

  /* ── guards ── */
  if (!templateMeta || !TemplateComponent) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <div style={{ textAlign: 'center' }}>
          <p style={{ color: '#6b7280', marginBottom: '12px' }}>Template not found.</p>
          <button onClick={() => navigate('/resources/resume-templates')}
            style={{ color: '#FF9933', fontWeight: '600', background: 'none', border: 'none', cursor: 'pointer' }}>
            ← Back to Templates
          </button>
        </div>
      </div>
    );
  }
  if (accessLoading) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <Loader2 size={32} style={{ color: '#FF9933', animation: 'spin 1s linear infinite' }} />
      </div>
    );
  }

  /* ── tab config ── */
  const TABS = [
    { id: 'basics',         label: 'Basics'      },
    { id: 'experience',     label: 'Experience'  },
    { id: 'internships',    label: 'Internships' },
    { id: 'education',      label: 'Education'   },
    { id: 'skills',         label: 'Skills'      },
    { id: 'projects',       label: 'Projects'    },
    { id: 'certifications', label: 'Certs'       },
    { id: 'achievements',   label: 'Awards'      },
    { id: 'training',       label: 'Training'    },
    { id: 'positions',      label: 'Positions'   },
    { id: 'languages',      label: 'Languages'   },
    { id: 'volunteering',   label: 'Volunteering'},
  ];

  /* ─────────────────── RENDER ─────────────────── */
  return (
    <div id="resume-page-root">
      <UpgradeModal
        isOpen={showUpgrade}
        onClose={() => { setShowUpgrade(false); if (accessDenied) navigate('/resources/resume-templates'); }}
        onSubscribed={() => { setShowUpgrade(false); setAccessDenied(false); window.location.reload(); }}
        featureLabel={`${templateMeta.name} template`}
      />

      <Navbar data-print-hide="true" />

      <div id="resume-main-layout" style={{
        display: 'flex', minHeight: 'calc(100vh - 64px)', marginTop: '64px',
        background: '#f1f5f9', fontFamily: 'Inter, system-ui, sans-serif',
      }}>

        {/* ══════════════ LEFT PANEL — Editor ══════════════ */}
        <div id="resume-editor-panel" style={{
          width: '380px', flexShrink: 0, background: '#fff',
          borderRight: '1px solid #e5e7eb', display: 'flex', flexDirection: 'column',
          height: 'calc(100vh - 64px)', position: 'sticky', top: '64px',
        }}>

          {/* header */}
          <div style={{ padding: '14px 16px', borderBottom: '1px solid #f3f4f6', flexShrink: 0 }}>
            {/* top row: back link + template name */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' }}>
              <button onClick={() => navigate('/resources/resume-templates')}
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#6b7280', display: 'flex', alignItems: 'center', gap: '3px', fontSize: '12px', fontWeight: '600', padding: 0 }}>
                <ArrowLeft size={14} /> Templates
              </button>
              <span style={{ color: '#d1d5db' }}>|</span>
              <span style={{ fontSize: '13px', fontWeight: '700', color: '#111', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{templateMeta.name}</span>
              {templateMeta.access === 'PREMIUM' && (
                <span style={{ background: '#FF9933', color: '#fff', fontSize: '9px', fontWeight: '700', padding: '2px 6px', borderRadius: '4px', whiteSpace: 'nowrap' }}>
                  <Crown size={8} style={{ display: 'inline', marginRight: '2px' }} />PREMIUM
                </span>
              )}
            </div>

            {/* resume selector */}
            <div ref={selectorRef} style={{ position: 'relative', marginBottom: '6px' }}>
              <button
                onClick={() => { setSelectorOpen(o => !o); setRenamingId(null); setConfirmDeleteId(null); }}
                style={{
                  width: '100%', display: 'flex', alignItems: 'center', gap: '6px',
                  background: '#f9fafb', border: '1px solid #e5e7eb', borderRadius: '6px',
                  padding: '6px 10px', cursor: 'pointer', fontSize: '12px', fontWeight: '600', color: '#374151',
                }}>
                <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'left' }}>
                  {resumeName}
                </span>
                <ChevronDown size={13} color="#9ca3af" />
              </button>

              {selectorOpen && (
                <div style={{
                  position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 50,
                  background: '#fff', border: '1px solid #e5e7eb', borderRadius: '8px',
                  boxShadow: '0 4px 16px rgba(0,0,0,0.1)', overflow: 'hidden', marginTop: '4px',
                }}>
                  {allResumes.map(resume => (
                    <div
                      key={resume._id}
                      onClick={() => { if (renamingId !== resume._id) switchToResume(resume); }}
                      style={{
                        display: 'flex', alignItems: 'center', gap: '6px',
                        padding: '8px 10px', cursor: 'pointer',
                        background: resume._id === resumeId ? '#fff8f0' : '#fff',
                        borderBottom: '1px solid #f3f4f6',
                      }}
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        setRenamingId(resume._id);
                        setRenameValue(resume.name || '');
                      }}
                    >
                      {renamingId === resume._id ? (
                        <input
                          autoFocus
                          value={renameValue}
                          onChange={e => setRenameValue(e.target.value)}
                          onClick={e => e.stopPropagation()}
                          onBlur={() => handleRenameSubmit(resume._id)}
                          onKeyDown={e => {
                            if (e.key === 'Enter') handleRenameSubmit(resume._id);
                            if (e.key === 'Escape') setRenamingId(null);
                          }}
                          style={{
                            flex: 1, fontSize: '12px', border: '1px solid #FF9933',
                            borderRadius: '4px', padding: '2px 6px', outline: 'none',
                          }}
                        />
                      ) : (
                        <span style={{ flex: 1, fontSize: '12px', fontWeight: resume._id === resumeId ? '700' : '500', color: '#374151', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {resume.name || 'Untitled'}
                        </span>
                      )}

                      {/* action icons */}
                      {confirmDeleteId === resume._id ? (
                        <span style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '11px' }}>
                          <button onClick={e => handleDelete(resume._id, e)}
                            style={{ background: '#ef4444', color: '#fff', border: 'none', borderRadius: '4px', padding: '2px 6px', cursor: 'pointer', fontSize: '11px', fontWeight: '700' }}>
                            Yes
                          </button>
                          <button onClick={e => { e.stopPropagation(); setConfirmDeleteId(null); }}
                            style={{ background: '#e5e7eb', color: '#374151', border: 'none', borderRadius: '4px', padding: '2px 6px', cursor: 'pointer', fontSize: '11px', fontWeight: '700' }}>
                            No
                          </button>
                        </span>
                      ) : (
                        <>
                          <button
                            title="Duplicate"
                            onClick={e => handleDuplicate(resume._id, e)}
                            style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#6b7280', padding: '2px', display: 'flex', flexShrink: 0 }}>
                            <Copy size={12} />
                          </button>
                          <button
                            title="Delete"
                            onClick={e => { e.stopPropagation(); setConfirmDeleteId(resume._id); }}
                            style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#ef4444', padding: '2px', display: 'flex', flexShrink: 0 }}>
                            <Trash2 size={12} />
                          </button>
                        </>
                      )}
                    </div>
                  ))}

                  {/* New Resume */}
                  <div
                    onClick={() => {
                      setResumeData({
                        name: '', title: '', email: '', phone: '', location: '',
                        linkedin: '', github: '', portfolio: '',
                        photo: '', summary: '',
                        experience: [], internships: [], education: [], skills: [],
                        softSkills: [], projects: [], certifications: [], achievements: [],
                        training: [], positions: [], languages: [], volunteering: [],
                      });
                      setResumeId(null);
                      setResumeName('New Resume ' + Date.now());
                      setSaveStatus('idle');
                      setSelectorOpen(false);
                    }}
                    style={{
                      padding: '8px 10px', cursor: 'pointer', fontSize: '12px',
                      fontWeight: '700', color: '#FF9933', display: 'flex', alignItems: 'center', gap: '5px',
                    }}>
                    <Plus size={12} /> New Resume
                  </div>
                </div>
              )}
            </div>

            {/* save-status indicator */}
            <div style={{ minHeight: '16px', display: 'flex', alignItems: 'center', gap: '5px' }}>
              {saveStatus === 'saving' && (
                <>
                  <Loader2 size={11} style={{ color: '#d97706', animation: 'spin 1s linear infinite' }} />
                  <span style={{ fontSize: '10px', fontWeight: '600', color: '#d97706' }}>Saving…</span>
                </>
              )}
              {saveStatus === 'saved' && (
                <>
                  <span style={{ fontSize: '10px', fontWeight: '600', color: '#16a34a' }}>✓ Saved</span>
                  {lastSaved && (
                    <span style={{ fontSize: '10px', color: '#9ca3af' }}>
                      {lastSaved.getHours().toString().padStart(2, '0')}:{lastSaved.getMinutes().toString().padStart(2, '0')}
                    </span>
                  )}
                </>
              )}
              {saveStatus === 'error' && (
                <>
                  <span style={{ fontSize: '10px', fontWeight: '600', color: '#ef4444' }}>⚠ Save failed</span>
                  <button
                    onClick={saveNow}
                    style={{ fontSize: '10px', fontWeight: '700', color: '#FF9933', background: 'none', border: 'none', cursor: 'pointer', padding: 0, textDecoration: 'underline' }}>
                    Retry
                  </button>
                </>
              )}
            </div>
          </div>

          {/* tabs */}
          <div style={{ display: 'flex', overflowX: 'auto', borderBottom: '1px solid #f3f4f6', flexShrink: 0 }}>
            {TABS.map(t => (
              <button key={t.id} onClick={() => setActiveTab(t.id)} style={{
                padding: '8px 11px', fontSize: '11px', fontWeight: '600', border: 'none',
                background: 'none', cursor: 'pointer', whiteSpace: 'nowrap',
                color: activeTab === t.id ? '#FF9933' : '#6b7280',
                borderBottom: activeTab === t.id ? '2px solid #FF9933' : '2px solid transparent',
              }}>{t.label}</button>
            ))}
          </div>

          {/* tab content — scrollable */}
          <div style={{ padding: '14px 16px', flex: 1, overflowY: 'auto' }}>
            {profileLoading && <p style={{ color: '#9ca3af', fontSize: '12px' }}>Loading profile…</p>}

            {/* ───── BASICS ───── */}
            {activeTab === 'basics' && (
              <>
                {/* Photo */}
                <div style={{ marginBottom: '14px' }}>
                  <label style={{ display: 'block', fontSize: '10px', fontWeight: '700', color: '#6b7280', marginBottom: '8px', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                    Profile Photo
                  </label>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                    <div style={{
                      width: '60px', height: '60px', borderRadius: '50%', flexShrink: 0,
                      background: '#f3f4f6', border: '2px solid #e5e7eb', overflow: 'hidden',
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                    }}>
                      {resumeData.photo
                        ? <img src={resumeData.photo} alt="photo" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                        : <span style={{ fontSize: '20px', color: '#9ca3af' }}>👤</span>}
                    </div>
                    <div style={{ flex: 1 }}>
                      <label style={{
                        display: 'inline-block', padding: '5px 12px', borderRadius: '6px',
                        border: '1.5px solid #e5e7eb', background: '#f9fafb',
                        fontSize: '11px', fontWeight: '600', color: '#374151', cursor: 'pointer', marginBottom: '4px',
                      }}>
                        {resumeData.photo ? 'Change Photo' : 'Upload Photo'}
                        <input type="file" accept="image/*" style={{ display: 'none' }}
                          onChange={e => {
                            const file = e.target.files?.[0];
                            if (!file) return;
                            if (file.size > 2 * 1024 * 1024) { toast.error('Photo must be under 2 MB'); return; }
                            const reader = new FileReader();
                            reader.onload = ev => setResumeData(d => ({ ...d, photo: ev.target.result }));
                            reader.readAsDataURL(file);
                          }} />
                      </label>
                      {resumeData.photo && (
                        <button onClick={() => setResumeData(d => ({ ...d, photo: '' }))}
                          style={{ display: 'block', fontSize: '11px', color: '#ef4444', background: 'none', border: 'none', cursor: 'pointer', padding: 0, fontWeight: '600' }}>
                          Remove
                        </button>
                      )}
                      <p style={{ fontSize: '10px', color: '#9ca3af', margin: '2px 0 0' }}>JPG/PNG, max 2 MB</p>
                    </div>
                  </div>
                </div>
                <F label="Full Name *"         value={resumeData.name}      onChange={set('name')}      placeholder="e.g. Priya Sharma" />
                <F label="Professional Title"  value={resumeData.title}     onChange={set('title')}     placeholder="e.g. Software Engineer" />
                <F label="Email *"             value={resumeData.email}     onChange={set('email')}     placeholder="priya@email.com" />
                <F label="Phone"               value={resumeData.phone}     onChange={set('phone')}     placeholder="+91 98765 43210" />
                <F label="Location"            value={resumeData.location}  onChange={set('location')}  placeholder="City, State" />
                <F label="LinkedIn URL"        value={resumeData.linkedin}  onChange={set('linkedin')}  placeholder="linkedin.com/in/username" />
                <F label="GitHub URL"          value={resumeData.github}    onChange={set('github')}    placeholder="github.com/username" />
                <F label="Portfolio / Website" value={resumeData.portfolio} onChange={set('portfolio')} placeholder="yoursite.com" />
                <F label="Professional Summary" value={resumeData.summary}  onChange={set('summary')}
                  multiline placeholder="2–4 lines describing your expertise, skills, and career goals…" />
              </>
            )}

            {/* ───── EXPERIENCE ───── */}
            {activeTab === 'experience' && (
              <>
                {resumeData.experience.map((exp, i) => (
                  <ItemCard key={i} title={exp.title || exp.company} onRemove={() => remove('experience', i)}>
                    <F label="Job Title *"       value={exp.title}       onChange={e => update('experience', i, { title: e.target.value })}       placeholder="Software Engineer" />
                    <F label="Company *"         value={exp.company}     onChange={e => update('experience', i, { company: e.target.value })}     placeholder="Google" />
                    <F label="Employment Type"   value={exp.type}        onChange={e => update('experience', i, { type: e.target.value })}        placeholder="Full-time / Part-time / Contract" />
                    <F label="Location"          value={exp.location}    onChange={e => update('experience', i, { location: e.target.value })}    placeholder="Bengaluru, India" />
                    <F label="Start Date"        value={exp.startDate}   onChange={e => update('experience', i, { startDate: e.target.value })}   placeholder="Jan 2022" />
                    <F label="End Date"          value={exp.current ? '' : (exp.endDate || '')} onChange={e => update('experience', i, { endDate: e.target.value })}     placeholder="Present" />
                    <div style={{ display: 'flex', alignItems: 'center', gap: '7px', marginBottom: '10px' }}>
                      <input
                        type="checkbox"
                        id={`exp-current-${i}`}
                        checked={!!exp.current}
                        onChange={e => update('experience', i, { current: e.target.checked, endDate: e.target.checked ? '' : exp.endDate })}
                        style={{ width: '14px', height: '14px', accentColor: '#FF9933', cursor: 'pointer', flexShrink: 0 }}
                      />
                      <label htmlFor={`exp-current-${i}`} style={{ fontSize: '11px', fontWeight: '600', color: '#374151', cursor: 'pointer' }}>
                        Currently working here
                      </label>
                    </div>
                    <F label="Responsibilities / Achievements" value={exp.description} onChange={e => update('experience', i, { description: e.target.value })} multiline placeholder="Key contributions, achievements, technologies used…" />
                  </ItemCard>
                ))}
                <AddBtn label="Add Experience" onClick={() => add('experience', { title: '', company: '', type: '', location: '', startDate: '', endDate: '', current: false, description: '' })} />
              </>
            )}

            {/* ───── INTERNSHIPS ───── */}
            {activeTab === 'internships' && (
              <>
                {resumeData.internships.map((int, i) => (
                  <ItemCard key={i} title={int.role || int.org} onRemove={() => remove('internships', i)}>
                    <F label="Internship Role *"  value={int.role}        onChange={e => update('internships', i, { role: e.target.value })}        placeholder="Frontend Developer Intern" />
                    <F label="Organization *"     value={int.org}         onChange={e => update('internships', i, { org: e.target.value })}          placeholder="Infosys" />
                    <F label="Internship Type"    value={int.type}        onChange={e => update('internships', i, { type: e.target.value })}         placeholder="Remote / On-site / Hybrid" />
                    <F label="Location"           value={int.location}    onChange={e => update('internships', i, { location: e.target.value })}     placeholder="Mumbai, India" />
                    <F label="Start Date"         value={int.startDate}   onChange={e => update('internships', i, { startDate: e.target.value })}    placeholder="Jun 2023" />
                    <F label="End Date"           value={int.current ? '' : (int.endDate || '')} onChange={e => update('internships', i, { endDate: e.target.value })}      placeholder="Aug 2023" />
                    <div style={{ display: 'flex', alignItems: 'center', gap: '7px', marginBottom: '10px' }}>
                      <input
                        type="checkbox"
                        id={`int-current-${i}`}
                        checked={!!int.current}
                        onChange={e => update('internships', i, { current: e.target.checked, endDate: e.target.checked ? '' : int.endDate })}
                        style={{ width: '14px', height: '14px', accentColor: '#FF9933', cursor: 'pointer', flexShrink: 0 }}
                      />
                      <label htmlFor={`int-current-${i}`} style={{ fontSize: '11px', fontWeight: '600', color: '#374151', cursor: 'pointer' }}>
                        Currently interning here
                      </label>
                    </div>
                    <F label="Technologies"       value={int.tech}        onChange={e => update('internships', i, { tech: e.target.value })}         placeholder="React, Node.js, MongoDB" />
                    <F label="Description"        value={int.description} onChange={e => update('internships', i, { description: e.target.value })} multiline placeholder="Responsibilities, projects, outcomes…" />
                  </ItemCard>
                ))}
                <AddBtn label="Add Internship" onClick={() => add('internships', { role: '', org: '', type: '', location: '', startDate: '', endDate: '', current: false, tech: '', description: '' })} />
              </>
            )}

            {/* ───── EDUCATION ───── */}
            {activeTab === 'education' && (
              <>
                {resumeData.education.map((edu, i) => (
                  <ItemCard key={i} title={edu.degree || edu.institution} onRemove={() => remove('education', i)}>
                    <F label="Degree / Course *"     value={edu.degree}      onChange={e => update('education', i, { degree: e.target.value })}      placeholder="B.Tech Computer Science" />
                    <F label="Institution *"         value={edu.institution} onChange={e => update('education', i, { institution: e.target.value })} placeholder="IIT Delhi" />
                    <F label="Field / Specialization" value={edu.field}      onChange={e => update('education', i, { field: e.target.value })}       placeholder="Artificial Intelligence" />
                    <F label="Start Date"            value={edu.startDate}   onChange={e => update('education', i, { startDate: e.target.value })}   placeholder="2020" />
                    <F label="End Date / Expected"   value={edu.endDate}     onChange={e => update('education', i, { endDate: e.target.value })}     placeholder="2024" />
                    <F label="CGPA / GPA"            value={edu.cgpa}        onChange={e => update('education', i, { cgpa: e.target.value })}        placeholder="8.5 / 10" />
                    <F label="Percentage"            value={edu.percentage}  onChange={e => update('education', i, { percentage: e.target.value })}  placeholder="85%" />
                    <F label="Location"              value={edu.location}    onChange={e => update('education', i, { location: e.target.value })}    placeholder="New Delhi" />
                    <F label="Relevant Coursework"   value={edu.coursework}  onChange={e => update('education', i, { coursework: e.target.value })}  multiline placeholder="Data Structures, Algorithms, DBMS…" />
                    <F label="Academic Highlights"   value={edu.highlights}  onChange={e => update('education', i, { highlights: e.target.value })}  multiline placeholder="Achievements, awards, rank…" />
                  </ItemCard>
                ))}
                <AddBtn label="Add Education" onClick={() => add('education', { degree: '', institution: '', field: '', startDate: '', endDate: '', cgpa: '', percentage: '', location: '', coursework: '', highlights: '' })} />
              </>
            )}

            {/* ───── SKILLS ───── */}
            {activeTab === 'skills' && (
              <>
                <p style={{ fontSize: '11px', color: '#6b7280', marginBottom: '10px', lineHeight: '1.5' }}>
                  Enter one skill per line (or comma-separated). Add all technical skills here.
                </p>
                <textarea
                  rows={10}
                  value={resumeData.skills.join('\n')}
                  onChange={e => setResumeData(d => ({
                    ...d,
                    skills: e.target.value.split(/[\n,]+/).map(s => s.trim()).filter(Boolean),
                  }))}
                  placeholder={'React\nNode.js\nPython\nMySQL\nDocker\nAWS'}
                  style={{ width: '100%', padding: '8px 10px', border: '1px solid #e5e7eb', borderRadius: '6px', fontSize: '12px', resize: 'vertical', fontFamily: 'inherit', outline: 'none', boxSizing: 'border-box' }}
                />
                <div style={{ marginTop: '12px' }}>
                  <label style={{ display: 'block', fontSize: '10px', fontWeight: '700', color: '#6b7280', marginBottom: '6px', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                    Soft Skills
                  </label>
                  <textarea
                    rows={4}
                    value={resumeData.softSkills.join('\n')}
                    onChange={e => setResumeData(d => ({
                      ...d,
                      softSkills: e.target.value.split(/[\n,]+/).map(s => s.trim()).filter(Boolean),
                    }))}
                    placeholder={'Leadership\nTeam collaboration\nCommunication'}
                    style={{ width: '100%', padding: '8px 10px', border: '1px solid #e5e7eb', borderRadius: '6px', fontSize: '12px', resize: 'vertical', fontFamily: 'inherit', outline: 'none', boxSizing: 'border-box' }}
                  />
                </div>
              </>
            )}

            {/* ───── PROJECTS ───── */}
            {activeTab === 'projects' && (
              <>
                {resumeData.projects.map((p, i) => (
                  <ItemCard key={i} title={p.name} onRemove={() => remove('projects', i)}>
                    <F label="Project Name *"   value={p.name}        onChange={e => update('projects', i, { name: e.target.value })}        placeholder="AI Resume Parser" />
                    <F label="Role"             value={p.role}        onChange={e => update('projects', i, { role: e.target.value })}        placeholder="Lead Developer" />
                    <F label="Tech Stack"       value={p.techStack}   onChange={e => update('projects', i, { techStack: e.target.value })}   placeholder="React, FastAPI, OpenAI" />
                    <F label="Description *"    value={p.description} onChange={e => update('projects', i, { description: e.target.value })} multiline placeholder="What the project does, your contribution, results…" />
                    <F label="Start Date"       value={p.startDate}   onChange={e => update('projects', i, { startDate: e.target.value })}   placeholder="Jan 2024" />
                    <F label="End Date"         value={p.endDate}     onChange={e => update('projects', i, { endDate: e.target.value })}     placeholder="Mar 2024" />
                    <F label="GitHub URL"       value={p.github}      onChange={e => update('projects', i, { github: e.target.value })}      placeholder="github.com/user/project" />
                    <F label="Live Demo URL"    value={p.demo}        onChange={e => update('projects', i, { demo: e.target.value })}        placeholder="project.vercel.app" />
                  </ItemCard>
                ))}
                <AddBtn label="Add Project" onClick={() => add('projects', { name: '', role: '', description: '', techStack: '', startDate: '', endDate: '', github: '', demo: '' })} />
              </>
            )}

            {/* ───── CERTIFICATIONS ───── */}
            {activeTab === 'certifications' && (
              <>
                {resumeData.certifications.map((c, i) => (
                  <ItemCard key={i} title={c.name} onRemove={() => remove('certifications', i)}>
                    <F label="Certification Name *"  value={c.name}        onChange={e => update('certifications', i, { name: e.target.value })}        placeholder="AWS Certified Solutions Architect" />
                    <F label="Issuing Organization"  value={c.issuer}      onChange={e => update('certifications', i, { issuer: e.target.value })}      placeholder="Amazon Web Services" />
                    <F label="Issue Date"            value={c.issueDate}   onChange={e => update('certifications', i, { issueDate: e.target.value })}   placeholder="Mar 2024" />
                    <F label="Expiry Date"           value={c.expiryDate}  onChange={e => update('certifications', i, { expiryDate: e.target.value })}  placeholder="Mar 2027 / No Expiry" />
                    <F label="Credential ID"         value={c.credId}      onChange={e => update('certifications', i, { credId: e.target.value })}      placeholder="ABC-123456" />
                    <F label="Credential URL"        value={c.credUrl}     onChange={e => update('certifications', i, { credUrl: e.target.value })}     placeholder="credly.com/badges/…" />
                  </ItemCard>
                ))}
                <AddBtn label="Add Certification" onClick={() => add('certifications', { name: '', issuer: '', issueDate: '', expiryDate: '', credId: '', credUrl: '' })} />
              </>
            )}

            {/* ───── ACHIEVEMENTS ───── */}
            {activeTab === 'achievements' && (
              <>
                {resumeData.achievements.map((a, i) => (
                  <ItemCard key={i} title={a.title} onRemove={() => remove('achievements', i)}>
                    <F label="Achievement *"   value={a.title}        onChange={e => update('achievements', i, { title: e.target.value })}       placeholder="National Hackathon Winner" />
                    <F label="Organization"    value={a.org}          onChange={e => update('achievements', i, { org: e.target.value })}         placeholder="HackerEarth" />
                    <F label="Date"            value={a.date}         onChange={e => update('achievements', i, { date: e.target.value })}        placeholder="Oct 2023" />
                    <F label="Prize / Award"   value={a.prize}        onChange={e => update('achievements', i, { prize: e.target.value })}       placeholder="₹1,00,000 cash prize" />
                    <F label="Description"     value={a.description}  onChange={e => update('achievements', i, { description: e.target.value })} multiline placeholder="Details about the achievement…" />
                  </ItemCard>
                ))}
                <AddBtn label="Add Achievement" onClick={() => add('achievements', { title: '', org: '', date: '', prize: '', description: '' })} />
              </>
            )}

            {/* ───── TRAINING ───── */}
            {activeTab === 'training' && (
              <>
                {resumeData.training.map((t, i) => (
                  <ItemCard key={i} title={t.name} onRemove={() => remove('training', i)}>
                    <F label="Training / Course Name *" value={t.name}        onChange={e => update('training', i, { name: e.target.value })}         placeholder="Machine Learning Specialization" />
                    <F label="Organization"             value={t.org}         onChange={e => update('training', i, { org: e.target.value })}          placeholder="Coursera / deeplearning.ai" />
                    <F label="Duration"                 value={t.duration}    onChange={e => update('training', i, { duration: e.target.value })}      placeholder="3 months" />
                    <F label="Date Completed"           value={t.date}        onChange={e => update('training', i, { date: e.target.value })}          placeholder="Dec 2023" />
                    <F label="Skills Learned"           value={t.skills}      onChange={e => update('training', i, { skills: e.target.value })}        placeholder="Python, TensorFlow, Neural Networks" />
                  </ItemCard>
                ))}
                <AddBtn label="Add Training" onClick={() => add('training', { name: '', org: '', duration: '', date: '', skills: '' })} />
              </>
            )}

            {/* ───── POSITIONS ───── */}
            {activeTab === 'positions' && (
              <>
                {resumeData.positions.map((p, i) => (
                  <ItemCard key={i} title={p.position || p.org} onRemove={() => remove('positions', i)}>
                    <F label="Position *"       value={p.position}    onChange={e => update('positions', i, { position: e.target.value })}    placeholder="Vice President" />
                    <F label="Organization *"   value={p.org}         onChange={e => update('positions', i, { org: e.target.value })}         placeholder="Google Developer Student Club" />
                    <F label="Duration"         value={p.duration}    onChange={e => update('positions', i, { duration: e.target.value })}    placeholder="Aug 2022 – Jun 2023" />
                    <F label="Responsibilities" value={p.description} onChange={e => update('positions', i, { description: e.target.value })} multiline placeholder="Led team of 20, organized events…" />
                  </ItemCard>
                ))}
                <AddBtn label="Add Position" onClick={() => add('positions', { position: '', org: '', duration: '', description: '' })} />
              </>
            )}

            {/* ───── LANGUAGES ───── */}
            {activeTab === 'languages' && (
              <>
                {resumeData.languages.map((l, i) => (
                  <ItemCard key={i} title={l.language} onRemove={() => remove('languages', i)}>
                    <F label="Language *"    value={l.language}    onChange={e => update('languages', i, { language: e.target.value })}    placeholder="Hindi" />
                    <F label="Proficiency"   value={l.proficiency} onChange={e => update('languages', i, { proficiency: e.target.value })} placeholder="Native / Fluent / Intermediate / Basic" />
                  </ItemCard>
                ))}
                <AddBtn label="Add Language" onClick={() => add('languages', { language: '', proficiency: '' })} />
              </>
            )}

            {/* ───── VOLUNTEERING ───── */}
            {activeTab === 'volunteering' && (
              <>
                {resumeData.volunteering.map((v, i) => (
                  <ItemCard key={i} title={v.role || v.org} onRemove={() => remove('volunteering', i)}>
                    <F label="Role *"          value={v.role}        onChange={e => update('volunteering', i, { role: e.target.value })}        placeholder="Volunteer Tutor" />
                    <F label="Organization *"  value={v.org}         onChange={e => update('volunteering', i, { org: e.target.value })}         placeholder="Teach For India" />
                    <F label="Date / Duration" value={v.date}        onChange={e => update('volunteering', i, { date: e.target.value })}        placeholder="Jun 2022 – Present" />
                    <F label="Description"     value={v.description} onChange={e => update('volunteering', i, { description: e.target.value })} multiline placeholder="Impact, activities…" />
                  </ItemCard>
                ))}
                <AddBtn label="Add Volunteering" onClick={() => add('volunteering', { role: '', org: '', date: '', description: '' })} />
              </>
            )}
          </div>

          {/* ── Download button ── */}
          <div style={{ padding: '12px 16px', borderTop: '1px solid #f3f4f6', flexShrink: 0 }}>
            {accessDenied ? (
              <button onClick={() => setShowUpgrade(true)} style={{
                width: '100%', padding: '11px', borderRadius: '8px', border: 'none',
                background: '#f3f4f6', color: '#6b7280', fontWeight: '700', fontSize: '13px',
                cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '7px',
              }}>
                <Lock size={14} /> Upgrade to Download
              </button>
            ) : (
              <button onClick={handlePrint} disabled={printing} style={{
                width: '100%', padding: '11px', borderRadius: '8px', border: 'none',
                background: printing ? '#fdba74' : 'linear-gradient(135deg,#FF9933,#e68a2e)',
                color: '#fff', fontWeight: '700', fontSize: '13px',
                cursor: printing ? 'not-allowed' : 'pointer',
                display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '7px',
              }}>
                {printing
                  ? <><Loader2 size={14} style={{ animation: 'spin 1s linear infinite' }} /> Preparing PDF…</>
                  : <><Download size={14} /> Download PDF</>}
              </button>
            )}
            <p style={{ textAlign: 'center', fontSize: '10px', color: '#9ca3af', marginTop: '5px' }}>
              Opens browser print dialog → Save as PDF
            </p>
          </div>
        </div>

        {/* ══════════════ RIGHT PANEL — Live Preview ══════════════ */}
        <div id="resume-preview-panel" style={{ flex: 1, overflowY: 'auto', padding: '28px', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
          <div id="resume-preview-inner" style={{ width: '100%', maxWidth: '840px' }}>
            <div id="resume-preview-chrome" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
              <p style={{ fontSize: '11px', color: '#94a3b8', fontWeight: '700', textTransform: 'uppercase', letterSpacing: '0.07em', margin: 0 }}>
                Live Preview
              </p>
              <p style={{ fontSize: '11px', color: '#94a3b8', margin: 0 }}>A4 · PDF-ready</p>
            </div>

            {/*
              ╔══════════════════════════════════════════════════════╗
              ║  #resume-preview-printable                           ║
              ║  This element is ALWAYS in the DOM and visible.      ║
              ║  @media print hides everything EXCEPT this.          ║
              ║  No display toggling. No portals. No race condition.  ║
              ╚══════════════════════════════════════════════════════╝
            */}
            <div
              id="resume-preview-printable"
              style={{
                background: '#fff',
                boxShadow: '0 4px 6px -1px rgba(0,0,0,.07), 0 10px 40px -5px rgba(0,0,0,.12)',
                borderRadius: '4px',
                position: 'relative',
                overflow: 'visible',
              }}
            >
              {accessDenied && (
                <div id="resume-access-overlay" style={{
                  position: 'absolute', inset: 0, background: 'rgba(255,255,255,0.88)',
                  backdropFilter: 'blur(4px)', display: 'flex', flexDirection: 'column',
                  alignItems: 'center', justifyContent: 'center', zIndex: 10, borderRadius: '4px',
                }}>
                  <Lock size={32} style={{ color: '#FF9933', marginBottom: '10px' }} />
                  <p style={{ fontWeight: '700', fontSize: '15px', color: '#111', marginBottom: '4px' }}>Premium Template</p>
                  <p style={{ color: '#6b7280', fontSize: '12px', marginBottom: '14px', textAlign: 'center', maxWidth: '260px' }}>
                    Upgrade to use the {templateMeta.name} template.
                  </p>
                  <button onClick={() => setShowUpgrade(true)}
                    style={{ padding: '9px 22px', borderRadius: '8px', border: 'none', background: 'linear-gradient(135deg,#FF9933,#e68a2e)', color: '#fff', fontWeight: '700', fontSize: '13px', cursor: 'pointer' }}>
                    <Crown size={13} style={{ display: 'inline', marginRight: '5px' }} /> View Plans
                  </button>
                </div>
              )}

              {/* THE TEMPLATE — always rendered, always in DOM */}
              <TemplateComponent data={resumeData} />
            </div>
          </div>
        </div>
      </div>
      <ResumePDFRenderer TemplateComponent={TemplateComponent} data={resumeData} />
    </div>
  );
};

const ResumeBuilder = () => (
  <SubscriptionProvider>
    <ResumeBuilderInner />
  </SubscriptionProvider>
);

export default ResumeBuilder;
