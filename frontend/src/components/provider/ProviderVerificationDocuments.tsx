import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Clock3, FileText, Upload, XCircle } from 'lucide-react';
import toast from 'react-hot-toast';
import { ApiService } from '../../services/api';
import type { VerificationDocument } from '../../types';

interface ProviderVerificationDocumentsProps {
  currentUserId?: number;
}

const DOCUMENT_TYPES = [
  { value: 'BUSINESS_REGISTRATION', label: 'Business registration / incorporation certificate' },
  { value: 'OPERATING_LICENSE', label: 'Operating permit / county business license' },
  { value: 'IDENTITY_DOCUMENT', label: 'National ID / passport' },
  { value: 'TAX_COMPLIANCE', label: 'KRA tax compliance / PIN certificate' },
  { value: 'HEALTH_SAFETY', label: 'Health, safety or fire inspection clearance' },
  { value: 'INSURANCE', label: 'Public liability insurance' },
  { value: 'OTHER', label: 'Other supporting document' },
];

const statusPresentation = {
  PENDING: { icon: Clock3, color: '#92400e', background: '#fef3c7' },
  APPROVED: { icon: CheckCircle2, color: '#166534', background: '#dcfce7' },
  REJECTED: { icon: XCircle, color: '#991b1b', background: '#fee2e2' },
  EXPIRED: { icon: AlertCircle, color: '#475569', background: '#e2e8f0' },
} as const;

export const ProviderVerificationDocuments: React.FC<ProviderVerificationDocumentsProps> = ({
  currentUserId,
}) => {
  const [documents, setDocuments] = useState<VerificationDocument[]>([]);
  const [documentType, setDocumentType] = useState('BUSINESS_REGISTRATION');
  const [title, setTitle] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [isUploading, setIsUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let isCurrent = true;
    void ApiService.getVerificationDocumentsStrict({ user: currentUserId })
      .then((result) => {
        if (isCurrent) setDocuments(result);
      })
      .catch((error: unknown) => {
        if (isCurrent) {
          setLoadError(error instanceof Error ? error.message : 'Could not load verification documents.');
        }
      })
      .finally(() => {
        if (isCurrent) setIsLoading(false);
      });

    return () => {
      isCurrent = false;
    };
  }, [currentUserId]);

  const handleUpload = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!file) {
      toast.error('Choose a document file to upload.');
      return;
    }

    const formData = new FormData();
    formData.append('document_type', documentType);
    formData.append('title', title.trim() || file.name);
    formData.append('file', file);
    if (expiryDate) formData.append('expiry_date', expiryDate);

    setIsUploading(true);
    try {
      const result = await ApiService.uploadVerificationDocument(formData, currentUserId);
      const uploadedDocument = result.data;
      if (!result.success || !uploadedDocument) {
        throw new Error(result.error || 'Failed to upload verification document.');
      }

      setDocuments((current) => [uploadedDocument, ...current]);
      setLoadError('');
      setTitle('');
      setExpiryDate('');
      setFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      toast.success('Document uploaded and sent to the admin review queue.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to upload verification document.');
    } finally {
      setIsUploading(false);
    }
  };

  return (
    <section className="listing-form-card featured-card" aria-labelledby="provider-documents-heading">
      <div className="listing-card-header">
        <div className="listing-card-icon-bubble mint">
          <FileText size={22} />
        </div>
        <div>
          <h2 id="provider-documents-heading" className="listing-card-title">Verification Documents</h2>
          <p className="listing-card-subtitle">
            Submit business documents with your business profile. At least one valid document must be approved before your business account can be approved. Files are private and linked to your provider account.
          </p>
        </div>
      </div>

      <form onSubmit={handleUpload} style={{ padding: '20px 24px' }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '14px' }}>
          <label className="listing-field-group">
            <span className="listing-field-label">Document type</span>
            <select
              className="listing-select"
              value={documentType}
              onChange={(event) => setDocumentType(event.target.value)}
              required
            >
              {DOCUMENT_TYPES.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </label>

          <label className="listing-field-group">
            <span className="listing-field-label">Document title (optional)</span>
            <input
              className="listing-input"
              type="text"
              maxLength={200}
              placeholder="e.g. 2026 business permit"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
          </label>

          <label className="listing-field-group">
            <span className="listing-field-label">Expiry date (optional)</span>
            <input
              className="listing-input"
              type="date"
              value={expiryDate}
              onChange={(event) => setExpiryDate(event.target.value)}
            />
          </label>

          <label className="listing-field-group">
            <span className="listing-field-label">Choose file</span>
            <input
              ref={fileInputRef}
              className="listing-input"
              type="file"
              accept=".pdf,.jpg,.jpeg,.png,.webp"
              onChange={(event) => setFile(event.target.files?.[0] || null)}
              required
            />
          </label>
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '16px' }}>
          <button type="submit" className="btn-listing-submit" disabled={isUploading || !file}>
            <Upload size={16} />
            {isUploading ? 'Uploading...' : 'Upload for Review'}
          </button>
        </div>
      </form>

      <div style={{ padding: '0 24px 22px' }} aria-live="polite">
        <h3 style={{ margin: '0 0 10px', fontSize: '0.95rem', color: '#1e293b' }}>Submitted documents</h3>
        {isLoading ? (
          <p style={{ margin: 0, color: '#64748b', fontSize: '0.85rem' }}>Loading your documents...</p>
        ) : loadError ? (
          <p role="alert" style={{ margin: 0, color: '#991b1b', fontSize: '0.85rem' }}>{loadError}</p>
        ) : documents.length === 0 ? (
          <p style={{ margin: 0, color: '#64748b', fontSize: '0.85rem' }}>No verification documents uploaded yet.</p>
        ) : (
          <div style={{ display: 'grid', gap: '10px' }}>
            {documents.map((document) => {
              const status = statusPresentation[document.status];
              const StatusIcon = status.icon;

              return (
                <article key={document.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '14px', padding: '12px 14px', border: '1px solid #e2e8f0', borderRadius: '10px' }}>
                  <div style={{ minWidth: 0 }}>
                    <strong style={{ display: 'block', color: '#1e293b', fontSize: '0.88rem' }}>
                      {document.title || document.document_type_display}
                    </strong>
                    <span style={{ display: 'block', color: '#64748b', fontSize: '0.78rem', marginTop: '3px', overflowWrap: 'anywhere' }}>
                      {document.file_name || document.document_type_display}
                    </span>
                    {document.rejection_reason && (
                      <span style={{ display: 'block', color: '#991b1b', fontSize: '0.78rem', marginTop: '5px' }}>
                        Admin feedback: {document.rejection_reason}
                      </span>
                    )}
                  </div>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', padding: '4px 8px', borderRadius: '999px', color: status.color, background: status.background, fontSize: '0.72rem', fontWeight: 700, whiteSpace: 'nowrap' }}>
                    <StatusIcon size={13} /> {document.status_display}
                  </span>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
};
