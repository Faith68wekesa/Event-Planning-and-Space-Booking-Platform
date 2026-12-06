import React, { useRef, useState } from 'react';
import { FileText, Plus, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';

export interface ListingVerificationDocumentDraft {
  file: File;
  document_type: string;
  title: string;
  expiry_date: string;
}

interface ListingVerificationDocumentsProps {
  documents: ListingVerificationDocumentDraft[];
  onChange: (documents: ListingVerificationDocumentDraft[]) => void;
  disabled?: boolean;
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

export const ListingVerificationDocuments: React.FC<ListingVerificationDocumentsProps> = ({
  documents,
  onChange,
  disabled = false,
}) => {
  const [documentType, setDocumentType] = useState('BUSINESS_REGISTRATION');
  const [title, setTitle] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const addDocument = () => {
    if (!file) {
      toast.error('Choose a verification document to add.');
      return;
    }

    onChange([...documents, {
      file,
      document_type: documentType,
      title: title.trim() || file.name,
      expiry_date: expiryDate,
    }]);
    setTitle('');
    setExpiryDate('');
    setFile(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  return (
    <section style={{ margin: '8px 0 20px', padding: '18px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '12px' }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: '10px', marginBottom: '14px' }}>
        <FileText size={20} color="#0F8F7A" />
        <div>
          <h3 style={{ margin: '0 0 5px', color: '#14213D', fontSize: '1.05rem', fontWeight: 800 }}>
            Business Verification Documents *
          </h3>
          <p style={{ margin: 0, color: '#64748b', fontSize: '0.85rem', lineHeight: 1.45 }}>
            Upload at least one document for this listing. An administrator must approve a valid document before approving the listing.
          </p>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '12px' }}>
        <label className="listing-field-group">
          <span className="listing-field-label">Document type</span>
          <select
            className="listing-select"
            value={documentType}
            onChange={(event) => setDocumentType(event.target.value)}
            disabled={disabled}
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
            disabled={disabled}
          />
        </label>

        <label className="listing-field-group">
          <span className="listing-field-label">Expiry date (optional)</span>
          <input
            className="listing-input"
            type="date"
            value={expiryDate}
            onChange={(event) => setExpiryDate(event.target.value)}
            disabled={disabled}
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
            disabled={disabled}
          />
        </label>
      </div>

      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '12px' }}>
        <button type="button" className="btn-listing-submit" onClick={addDocument} disabled={disabled}>
          <Plus size={16} /> Add Document
        </button>
      </div>

      {documents.length > 0 && (
        <div style={{ display: 'grid', gap: '8px', marginTop: '14px' }} aria-live="polite">
          {documents.map((document, index) => (
            <div key={`${document.file.name}-${document.file.lastModified}-${index}`} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', padding: '9px 11px', background: '#fff', border: '1px solid #e2e8f0', borderRadius: '8px' }}>
              <span style={{ minWidth: 0, color: '#334155', fontSize: '0.82rem', overflowWrap: 'anywhere' }}>
                <strong>{document.title}</strong> · {document.document_type.replace(/_/g, ' ')}
              </span>
              <button
                type="button"
                onClick={() => onChange(documents.filter((_, currentIndex) => currentIndex !== index))}
                disabled={disabled}
                aria-label={`Remove ${document.title}`}
                style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', flexShrink: 0, padding: '5px 8px', color: '#b91c1c', background: '#fff', border: '1px solid #fecaca', borderRadius: '6px', cursor: disabled ? 'not-allowed' : 'pointer' }}
              >
                <Trash2 size={14} /> Remove
              </button>
            </div>
          ))}
        </div>
      )}
    </section>
  );
};
