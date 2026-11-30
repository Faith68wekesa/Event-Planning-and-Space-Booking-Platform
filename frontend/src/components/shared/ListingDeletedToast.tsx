import { CheckCircle2, X } from 'lucide-react';
import toast from 'react-hot-toast';

export const showListingDeletedToast = (title: string, id?: string) => {
  const options = {
    duration: 4500,
    position: 'top-center' as const,
    ...(id ? { id } : {}),
  };

  toast.custom(
    (toastItem) => (
      <div
        role="status"
        aria-live="polite"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '14px',
          width: 'min(440px, calc(100vw - 32px))',
          padding: '16px',
          border: '1px solid #a7f3d0',
          borderRadius: '16px',
          background: '#ffffff',
          boxShadow: '0 18px 45px rgba(15, 23, 42, 0.16)',
          opacity: toastItem.visible ? 1 : 0,
          transform: toastItem.visible ? 'translateY(0)' : 'translateY(-8px)',
          transition: 'opacity 180ms ease, transform 180ms ease',
        }}
      >
        <div
          aria-hidden="true"
          style={{
            display: 'grid',
            placeItems: 'center',
            width: '44px',
            height: '44px',
            flexShrink: 0,
            borderRadius: '14px',
            background: '#ecfdf5',
            color: '#059669',
          }}
        >
          <CheckCircle2 size={25} />
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <p style={{ margin: 0, color: '#0f172a', fontSize: '0.95rem', fontWeight: 800 }}>
            Listing deleted
          </p>
          <p
            style={{
              margin: '4px 0 0',
              color: '#64748b',
              fontSize: '0.82rem',
              lineHeight: 1.4,
              overflowWrap: 'anywhere',
            }}
          >
            <strong style={{ color: '#334155' }}>{title}</strong> was removed successfully.
          </p>
        </div>
        <button
          type="button"
          aria-label="Dismiss notification"
          onClick={() => toast.dismiss(toastItem.id)}
          style={{
            display: 'grid',
            placeItems: 'center',
            width: '32px',
            height: '32px',
            flexShrink: 0,
            border: 'none',
            borderRadius: '9px',
            background: 'transparent',
            color: '#94a3b8',
            cursor: 'pointer',
          }}
        >
          <X size={17} />
        </button>
      </div>
    ),
    options,
  );
};
