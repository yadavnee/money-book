import React, { useState, useRef, useEffect } from 'react';
import { X, QrCode, Camera, Upload, CheckCircle2, Sparkles, Square } from 'lucide-react';
import type { CategoryMeta, TransactionType } from '../types';

interface ScanAnalysis {
  merchantName: string;
  vpa: string | null;
  mcc: string | null;
  amount: number | null;
  note: string;
  category: string;
  merchantType: string;
  confidence: number;
  reason: string;
  isUpi: boolean;
}

interface ScannerModalProps {
  open: boolean;
  categories: CategoryMeta[];
  onClose: () => void;
  onLogAnalyzed: (payload: {
    type: TransactionType;
    amount: number;
    category: string;
    title: string;
    notes: string;
    occurred_at: string;
  }) => Promise<void>;
}

const SAMPLE_QR_PRESETS = [
  {
    label: 'Chai & Cafe QR',
    payload: 'upi://pay?pa=chaipoint@okaxis&pn=Chai%20Point%20Cafe&am=18.50&mc=5814&tn=Cold%20Coffee%20and%20Bun',
  },
  {
    label: 'Zudio Store QR',
    payload: 'upi://pay?pa=zudio.retail@icici&pn=Zudio%20Apparel%20Store&am=64.00&mc=5651&tn=Weekend%20Tee',
  },
  {
    label: 'City Metro QR',
    payload: 'upi://pay?pa=metro.transit@sbi&pn=City%20Metro%20Rail&am=14.20&mc=4111&tn=Smart%20Card%20Topup',
  },
  {
    label: 'Pharmacy QR',
    payload: 'upi://pay?pa=apollopharmacy@hdfc&pn=Apollo%20Pharmacy&am=29.00&mc=5912&tn=Wellness%20Kit',
  },
];

interface BarcodeDetectorLike {
  detect(source: ImageBitmapSource): Promise<Array<{ rawValue?: string }>>;
}

export const ScannerModal: React.FC<ScannerModalProps> = ({ open, categories, onClose, onLogAnalyzed }) => {
  const [rawInput, setRawInput] = useState(SAMPLE_QR_PRESETS[0].payload);
  const [analysis, setAnalysis] = useState<ScanAnalysis | null>(null);
  const [editAmount, setEditAmount] = useState('18.50');
  const [editCategory, setEditCategory] = useState('Food & Dining');
  const [editTitle, setEditTitle] = useState('');
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraStatus, setCameraStatus] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);

  const stopCamera = () => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  };

  useEffect(() => {
    if (!open) {
      stopCamera();
    }
    return () => stopCamera();
  }, [open]);

  const runAnalysis = async (payload: string) => {
    const res = await fetch('/api/scanner/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ qrPayload: payload }),
    });
    if (!res.ok) return;
    const data: { analysis: ScanAnalysis } = await res.json();
    setAnalysis(data.analysis);
    setEditTitle(data.analysis.merchantName);
    setEditCategory(data.analysis.category);
    if (data.analysis.amount) {
      setEditAmount(String(data.analysis.amount));
    }
  };

  useEffect(() => {
    if (open) {
      runAnalysis(rawInput);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const startCameraScan = async () => {
    setCameraStatus('');
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraStatus('Camera API unavailable here; paste/select a QR payload or upload an image.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      streamRef.current = stream;
      setCameraActive(true);
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }

      const DetectorCtor = (window as unknown as { BarcodeDetector?: new (opts: { formats: string[] }) => BarcodeDetectorLike })
        .BarcodeDetector;
      if (!DetectorCtor) {
        setCameraStatus('Live camera active. Auto QR decoding requires Chromium BarcodeDetector; you can also paste/select QR below.');
        return;
      }

      const detector = new DetectorCtor({ formats: ['qr_code'] });
      const scanFrame = async () => {
        if (!videoRef.current || !streamRef.current) return;
        try {
          const codes = await detector.detect(videoRef.current);
          if (codes.length > 0 && codes[0].rawValue) {
            const val = codes[0].rawValue;
            setRawInput(val);
            await runAnalysis(val);
            stopCamera();
            setCameraStatus('QR detected and classified automatically.');
            return;
          }
        } catch {
          // Ignore single frame decode error
        }
        rafRef.current = requestAnimationFrame(scanFrame);
      };
      rafRef.current = requestAnimationFrame(scanFrame);
    } catch {
      setCameraStatus('Camera permission denied or no camera found. Use image upload or QR presets below.');
    }
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const DetectorCtor = (window as unknown as { BarcodeDetector?: new (opts: { formats: string[] }) => BarcodeDetectorLike })
      .BarcodeDetector;
    if (DetectorCtor) {
      try {
        const bitmap = await createImageBitmap(file);
        const detector = new DetectorCtor({ formats: ['qr_code'] });
        const codes = await detector.detect(bitmap);
        if (codes.length > 0 && codes[0].rawValue) {
          setRawInput(codes[0].rawValue);
          await runAnalysis(codes[0].rawValue);
          setCameraStatus(`Decoded QR from ${file.name}.`);
          return;
        }
      } catch {
        // Fallback to filename classification
      }
    }
    const fallbackName = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
    setRawInput(fallbackName);
    await runAnalysis(fallbackName);
    setCameraStatus(`Analyzed merchant label from "${file.name}".`);
  };

  if (!open) return null;

  const expenseCategories = categories.filter((c) => c.type === 'expense');

  const handleConfirmLog = async (e: React.FormEvent) => {
    e.preventDefault();
    const numAmt = Number(editAmount);
    if (!editTitle.trim() || !Number.isFinite(numAmt) || numAmt <= 0) return;
    setSubmitting(true);
    try {
      await onLogAnalyzed({
        type: 'expense',
        amount: numAmt,
        category: editCategory,
        title: editTitle.trim(),
        notes: analysis
          ? `QR Auto-Classified (${analysis.merchantType}${analysis.vpa ? ` · ${analysis.vpa}` : ''})`
          : 'Scanned merchant entry',
        occurred_at: new Date().toISOString().slice(0, 10),
      });
      stopCamera();
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card scanner-modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="card-title-row">
            <QrCode size={16} />
            <h3>Smart Merchant &amp; QR Scanner</h3>
          </div>
          <button type="button" className="icon-close" onClick={onClose}>
            <X size={15} />
          </button>
        </div>

        <p className="scanner-subtitle">
          Scan any UPI QR or merchant code—Lombard identifies food, shopping, transit, or utility bills and categorizes them automatically.
        </p>

        <div className="scanner-controls-row">
          {!cameraActive ? (
            <button type="button" className="btn-mini" onClick={startCameraScan}>
              <Camera size={13} />
              <span>Start Camera Scan</span>
            </button>
          ) : (
            <button type="button" className="btn-mini" onClick={stopCamera}>
              <Square size={12} />
              <span>Stop Camera</span>
            </button>
          )}
          <label className="btn-mini upload-label">
            <Upload size={13} />
            <span>Upload QR Image</span>
            <input type="file" accept="image/*" onChange={handleImageUpload} hidden />
          </label>
        </div>

        {cameraActive && (
          <div className="camera-preview-box">
            <video ref={videoRef} playsInline muted className="camera-video" />
            <div className="camera-reticle" />
          </div>
        )}

        {cameraStatus && <div className="scanner-status-note">{cameraStatus}</div>}

        <div className="preset-strip">
          {SAMPLE_QR_PRESETS.map((p) => (
            <button
              key={p.label}
              type="button"
              className={`btn-mini ${rawInput === p.payload ? 'dock-btn-active' : ''}`}
              onClick={() => {
                setRawInput(p.payload);
                runAnalysis(p.payload);
              }}
            >
              {p.label}
            </button>
          ))}
        </div>

        <div className="scanner-raw-row">
          <input
            type="text"
            value={rawInput}
            onChange={(e) => setRawInput(e.target.value)}
            placeholder="Paste UPI QR string (upi://pay?pa=...) or merchant name"
          />
          <button type="button" className="btn-primary-sm" onClick={() => runAnalysis(rawInput)}>
            Analyze
          </button>
        </div>

        {analysis && (
          <div className="analysis-box">
            <div className="analysis-top">
              <span className="analysis-badge">
                <Sparkles size={12} />
                {analysis.merchantType}
              </span>
              <span className="analysis-conf">{Math.round(analysis.confidence * 100)}% match</span>
            </div>
            <div className="analysis-reason">{analysis.reason}</div>
          </div>
        )}

        <form onSubmit={handleConfirmLog} className="modal-form">
          <div className="form-two-col">
            <label>
              <span>Detected Merchant</span>
              <input type="text" value={editTitle} onChange={(e) => setEditTitle(e.target.value)} required />
            </label>
            <label>
              <span>Amount (₹)</span>
              <input
                type="number"
                min="0.01"
                step="0.01"
                value={editAmount}
                onChange={(e) => setEditAmount(e.target.value)}
                required
              />
            </label>
          </div>

          <label>
            <span>Auto-Assigned Category</span>
            <select value={editCategory} onChange={(e) => setEditCategory(e.target.value)}>
              {expenseCategories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.id}
                </option>
              ))}
            </select>
          </label>

          <div className="modal-actions">
            <button type="button" className="btn-ghost" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn-primary" disabled={submitting}>
              <CheckCircle2 size={14} />
              <span>{submitting ? 'Logging...' : 'Confirm & Track Spend'}</span>
            </button>
          </div>
        </form>

        <div className="analysis-box" style={{ marginTop: 12, marginBottom: 0, borderLeftColor: 'var(--accent)' }}>
          <div className="analysis-top">
            <span className="analysis-badge" style={{ color: 'var(--accent)' }}>
              GPay / UPI Auto-Sync Webhook
            </span>
          </div>
          <div className="analysis-reason">
            For hands-free Google Pay logging, point Android MacroDroid/Tasker or an iOS Shortcut to{' '}
            <code>POST /api/ingest/upi-notification</code> with <code>{`{"text": "<notification text>"}`}</code>.
          </div>
        </div>
      </div>
    </div>
  );
};
