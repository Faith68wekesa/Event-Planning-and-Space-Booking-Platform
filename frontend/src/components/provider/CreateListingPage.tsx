import React, { useEffect, useRef, useState } from 'react';
import {
  Wrench,
  Building2,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Info,
  ImagePlus,
  Lightbulb,
  Send,
  Sparkles,
  Trash2
} from 'lucide-react';
import toast from 'react-hot-toast';
import { ApiService } from '../../services/api';
import type { Venue } from '../../types';
import { cleanImageUrl } from '../../utils/imageUtils';
import { parseServiceDescription } from '../../utils/serviceDescription';
import {
  ListingVerificationDocuments,
  type ListingVerificationDocumentDraft,
} from './ProviderVerificationDocuments';

interface PortfolioDraft {
  id?: number;
  image_url: string;
  caption: string;
  display_order: number;
  file?: File;
  preview_url: string;
}

interface CreateListingPageProps {
  onBack: () => void;
  onSuccess: () => void;
  currentVendorId?: number;
  currentOwnerId?: number;
  currentUserId?: number;
  defaultMode?: 'service' | 'venue';
  editingListing?: Venue | null;
}

export const CreateListingPage: React.FC<CreateListingPageProps> = ({
  onBack,
  onSuccess,
  currentVendorId,
  currentOwnerId,
  currentUserId,
  defaultMode = 'service',
  editingListing = null,
}) => {
  const nyeriCountyLocation = 'Nyeri County, Kenya';
  const nyeriLocationOptions = [
    'Nyeri',
    'Karatina',
    'Othaya',
    'Mukurwe-ini',
    'Chaka',
    'Kiganjo',
    'Mweiga',
    'Endarasha',
    'Naro Moru',
    'Ihururu',
    'Giakanja',
    'Wamagana',
    'Gakindu',
  ];
  const serviceCategoryOptions = ['PHOTOGRAPHY', 'CATERING', 'DECORATION', 'ENTERTAINMENT', 'PLANNING', 'SOUND'];
  const venueCategoryOptions = ['WEDDING', 'CONFERENCE', 'BIRTHDAY', 'OUTDOOR', 'PARTY', 'EXHIBITION'];
  const existingCustomServiceCategory = editingListing?.listing_type === 'SERVICE'
    && !serviceCategoryOptions.includes(editingListing.category);
  const existingCustomVenueCategory = editingListing?.listing_type === 'VENUE'
    && !venueCategoryOptions.includes(editingListing.category);
  const existingServiceDetails = editingListing?.listing_type === 'SERVICE'
    ? parseServiceDescription(editingListing.description || '')
    : null;
  const legacyServiceAdditionalInfo = existingServiceDetails
    ? [
      existingServiceDetails.inclusions
        ? `What's Included / Package Details:\n${existingServiceDetails.inclusions}`
        : '',
      existingServiceDetails.eventTypes
        ? `Supported Event Types:\n${existingServiceDetails.eventTypes}`
        : '',
      existingServiceDetails.equipment
        ? `Special Equipment & Capabilities:\n${existingServiceDetails.equipment}`
        : '',
    ].filter(Boolean).join('\n\n')
    : '';
  const [activeMode, setActiveMode] = useState<'service' | 'venue'>(
    editingListing
      ? editingListing.listing_type === 'SERVICE'
        ? 'service'
        : 'venue'
      : defaultMode
  );
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [persistedListingId, setPersistedListingId] = useState<number | null>(editingListing?.id ?? null);
  const [serviceVerificationDocuments, setServiceVerificationDocuments] = useState<ListingVerificationDocumentDraft[]>([]);
  const [venueVerificationDocuments, setVenueVerificationDocuments] = useState<ListingVerificationDocumentDraft[]>([]);
  const [hasUploadedServiceVerificationDocument, setHasUploadedServiceVerificationDocument] = useState(false);
  const [hasUploadedVenueVerificationDocument, setHasUploadedVenueVerificationDocument] = useState(false);
  const [portfolioImages, setPortfolioImages] = useState<PortfolioDraft[]>(() => (
    editingListing?.portfolio?.map(image => ({
      id: image.id,
      image_url: image.image_url,
      caption: image.caption || '',
      display_order: image.display_order,
      preview_url: cleanImageUrl(image.image_url),
    })) || []
  ));
  const [portfolioImageUrl, setPortfolioImageUrl] = useState('');
  const [removedPortfolioIds, setRemovedPortfolioIds] = useState<number[]>([]);
  const portfolioObjectUrls = useRef<string[]>([]);

  useEffect(() => () => {
    portfolioObjectUrls.current.forEach(url => URL.revokeObjectURL(url));
  }, []);

  useEffect(() => {
    setPersistedListingId(editingListing?.id ?? null);
    setServiceVerificationDocuments([]);
    setVenueVerificationDocuments([]);
    setHasUploadedServiceVerificationDocument(false);
    setHasUploadedVenueVerificationDocument(false);
    setPortfolioImages(editingListing?.portfolio?.map(image => ({
      id: image.id,
      image_url: image.image_url,
      caption: image.caption || '',
      display_order: image.display_order,
      preview_url: cleanImageUrl(image.image_url),
    })) || []);
    setPortfolioImageUrl('');
    setRemovedPortfolioIds([]);
    if (editingListing?.listing_type === 'SERVICE') {
      const location = (editingListing.location || '').trim();
      const choice = location
        ? (location.toLowerCase() === nyeriCountyLocation.toLowerCase()
          || nyeriLocationOptions.includes(location)
          ? location
          : 'OTHER')
        : '';
      setServiceLocationChoice(choice);
      setCustomServiceLocation(choice === 'OTHER' ? location.replace(/, Nyeri County, Kenya$/i, '').trim() : '');
      setServiceAddress(editingListing.address || '');
    }
    if (editingListing?.listing_type === 'VENUE') {
      const location = (editingListing.location || '').trim();
      const choice = location
        ? (location.toLowerCase() === nyeriCountyLocation.toLowerCase()
          || nyeriLocationOptions.includes(location)
          ? location
          : 'OTHER')
        : '';
      setVenueLocationChoice(choice);
      setCustomVenueLocation(choice === 'OTHER' ? location.replace(/, Nyeri County, Kenya$/i, '').trim() : '');
      setVenueAddress(editingListing.address || '');
    }
  }, [editingListing?.id]);

  const uploadListingVerificationDocuments = async (
    listingId: number,
    documents: ListingVerificationDocumentDraft[],
    setDocuments: React.Dispatch<React.SetStateAction<ListingVerificationDocumentDraft[]>>,
    setHasUploadedDocument: React.Dispatch<React.SetStateAction<boolean>>,
  ) => {
    for (const document of documents) {
      const formData = new FormData();
      formData.append('listing', listingId.toString());
      formData.append('document_type', document.document_type);
      formData.append('title', document.title);
      formData.append('file', document.file);
      if (document.expiry_date) formData.append('expiry_date', document.expiry_date);

      const result = await ApiService.uploadVerificationDocument(formData, currentUserId);
      if (!result.success || !result.data) {
        throw new Error(result.error || `Failed to upload ${document.file.name}.`);
      }

      setDocuments((current) => current.filter((item) => item !== document));
      setHasUploadedDocument(true);
    }
  };

  const handlePortfolioFiles = (files: FileList | null) => {
    if (!files) return;
    const newImages: PortfolioDraft[] = [];

    Array.from(files).forEach(file => {
      if (!file.type.startsWith('image/')) {
        toast.error(`${file.name} is not an image.`);
        return;
      }
      if (file.size > 5 * 1024 * 1024) {
        toast.error(`${file.name} exceeds the 5 MB image limit.`);
        return;
      }

      const previewUrl = URL.createObjectURL(file);
      portfolioObjectUrls.current.push(previewUrl);
      newImages.push({
        image_url: '',
        caption: '',
        display_order: portfolioImages.length + newImages.length + 1,
        file,
        preview_url: previewUrl,
      });
    });

    if (newImages.length) {
      setPortfolioImages(previous => [...previous, ...newImages]);
    }
  };

  const removePortfolioImage = (index: number) => {
    const image = portfolioImages[index];
    if (image?.id) setRemovedPortfolioIds(ids => [...ids, image.id!]);
    setPortfolioImages(previous => previous.filter((_, currentIndex) => currentIndex !== index));
  };

  const movePortfolioImage = (index: number, direction: -1 | 1) => {
    setPortfolioImages(previous => {
      const targetIndex = index + direction;
      if (targetIndex < 0 || targetIndex >= previous.length) return previous;
      const reordered = [...previous];
      [reordered[index], reordered[targetIndex]] = [reordered[targetIndex], reordered[index]];
      return reordered;
    });
  };

  const persistPortfolio = async (venueId: number) => {
    for (const id of removedPortfolioIds) {
      const deleted = await ApiService.deletePortfolioImage(id);
      if (!deleted) throw new Error('Failed to remove a portfolio image.');
      setRemovedPortfolioIds(previous => previous.filter(removedId => removedId !== id));
    }

    for (const [index, image] of portfolioImages.entries()) {
      const imageData = {
        caption: image.caption.trim(),
        display_order: index + 1,
      };

      if (image.id) {
        await ApiService.updatePortfolioImage(image.id, imageData);
        continue;
      }

      const imageUrl = image.file ? await ApiService.uploadImage(image.file) : image.image_url;
      if (!imageUrl) throw new Error('Failed to upload a portfolio image.');
      const createdImage = await ApiService.createPortfolioImage({
        venue: venueId,
        image_url: imageUrl,
        ...imageData,
      });
      setPortfolioImages(previous => previous.map((item, currentIndex) => (
        currentIndex === index
          ? { ...item, id: createdImage.id, image_url: createdImage.image_url, file: undefined, preview_url: createdImage.image_url }
          : item
      )));
    }
  };

  const addPortfolioImageUrl = () => {
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(portfolioImageUrl.trim());
    } catch {
      toast.error('Enter a valid image URL.');
      return;
    }

    if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
      toast.error('Image URLs must use HTTP or HTTPS.');
      return;
    }

    const imageUrl = cleanImageUrl(parsedUrl.toString());
    if (!imageUrl) {
      toast.error('Enter a valid image URL.');
      return;
    }

    setPortfolioImages(previous => [...previous, {
      image_url: imageUrl,
      caption: 'Illustrative stock photo; not a photo of this venue.',
      display_order: previous.length + 1,
      preview_url: imageUrl,
    }]);
    setPortfolioImageUrl('');
  };

  const portfolioSection = (
    <section style={{ margin: '8px 0 20px', padding: '18px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '12px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px', flexWrap: 'wrap', marginBottom: '14px' }}>
        <div>
          <h3 style={{ margin: '0 0 5px', color: '#0f172a', fontSize: '1.05rem', fontWeight: 800 }}>Portfolio</h3>
          <p style={{ margin: 0, color: '#64748b', fontSize: '0.85rem', lineHeight: 1.45 }}>
            Showcase your work with photos that help customers understand what they can expect.
          </p>
        </div>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: '7px', padding: '9px 13px', borderRadius: '8px', background: '#0F8F7A', color: '#fff', fontSize: '0.84rem', fontWeight: 700, cursor: 'pointer', whiteSpace: 'nowrap' }}>
          <ImagePlus size={16} /> Add Portfolio Image
          <input
            type="file"
            accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
            multiple
            hidden
            onChange={(event) => {
              handlePortfolioFiles(event.target.files);
              event.target.value = '';
            }}
          />
        </label>
      </div>
      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '14px' }}>
        <input
          type="url"
          value={portfolioImageUrl}
          onChange={(event) => setPortfolioImageUrl(event.target.value)}
          placeholder="Paste an illustrative portfolio image URL"
          aria-label="Portfolio image URL"
          style={{ flex: '1 1 260px', minWidth: 0, padding: '9px 10px', border: '1px solid #cbd5e1', borderRadius: '8px', color: '#334155', fontSize: '0.85rem' }}
        />
        <button
          type="button"
          onClick={addPortfolioImageUrl}
          disabled={!portfolioImageUrl.trim()}
          style={{ padding: '9px 13px', border: 0, borderRadius: '8px', background: '#e2e8f0', color: '#334155', fontSize: '0.84rem', fontWeight: 700, cursor: portfolioImageUrl.trim() ? 'pointer' : 'not-allowed' }}
        >
          Add URL
        </button>
      </div>

      {portfolioImages.length === 0 ? (
        <div style={{ padding: '24px 12px', textAlign: 'center', background: '#fff', border: '1px dashed #cbd5e1', borderRadius: '9px', color: '#64748b', fontSize: '0.88rem' }}>
          No portfolio images have been added yet.
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: '12px' }}>
          {portfolioImages.map((image, index) => (
            <div key={image.id ?? image.preview_url} style={{ overflow: 'hidden', background: '#fff', border: '1px solid #e2e8f0', borderRadius: '10px' }}>
              <div style={{ height: '118px', position: 'relative', background: '#e2e8f0' }}>
                <img
                  src={image.preview_url}
                  alt={image.caption || `Portfolio image ${index + 1}`}
                  onError={(event) => { event.currentTarget.style.visibility = 'hidden'; }}
                  style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                />
                <div style={{ position: 'absolute', right: '6px', top: '6px', display: 'flex', gap: '4px' }}>
                  <button type="button" onClick={() => movePortfolioImage(index, -1)} disabled={index === 0} aria-label="Move image earlier" style={{ width: '28px', height: '28px', display: 'grid', placeItems: 'center', border: 0, borderRadius: '6px', background: '#ffffffed', color: '#334155', cursor: index === 0 ? 'not-allowed' : 'pointer', opacity: index === 0 ? 0.5 : 1 }}>
                    <ChevronUp size={16} />
                  </button>
                  <button type="button" onClick={() => movePortfolioImage(index, 1)} disabled={index === portfolioImages.length - 1} aria-label="Move image later" style={{ width: '28px', height: '28px', display: 'grid', placeItems: 'center', border: 0, borderRadius: '6px', background: '#ffffffed', color: '#334155', cursor: index === portfolioImages.length - 1 ? 'not-allowed' : 'pointer', opacity: index === portfolioImages.length - 1 ? 0.5 : 1 }}>
                    <ChevronDown size={16} />
                  </button>
                  <button type="button" onClick={() => removePortfolioImage(index)} aria-label="Remove portfolio image" style={{ width: '28px', height: '28px', display: 'grid', placeItems: 'center', border: 0, borderRadius: '6px', background: '#ffffffed', color: '#b91c1c', cursor: 'pointer' }}>
                    <Trash2 size={15} />
                  </button>
                </div>
              </div>
              <div style={{ padding: '8px' }}>
                <input
                  type="text"
                  maxLength={240}
                  value={image.caption}
                  onChange={(event) => setPortfolioImages(previous => previous.map((item, currentIndex) => currentIndex === index ? { ...item, caption: event.target.value } : item))}
                  placeholder="Optional caption"
                  aria-label={`Caption for portfolio image ${index + 1}`}
                  style={{ width: '100%', boxSizing: 'border-box', padding: '7px 8px', border: '1px solid #e2e8f0', borderRadius: '6px', color: '#334155', fontSize: '0.8rem' }}
                />
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );

  // Service form fields
  const [serviceName, setServiceName] = useState(editingListing?.title || '');
  const [serviceCategory, setServiceCategory] = useState<string>(
    existingCustomServiceCategory ? 'OTHER' : editingListing?.category || ''
  );
  const [customServiceCategory, setCustomServiceCategory] = useState(
    existingCustomServiceCategory ? editingListing?.category || '' : ''
  );
  const [serviceDesc, setServiceDesc] = useState(existingServiceDetails?.about || '');
  const [servicePrice, setServicePrice] = useState<number | ''>(
    editingListing?.price_per_day && editingListing.price_per_day > 0
      ? editingListing.price_per_day
      : ''
  );
  const [serviceCoverUrl, setServiceCoverUrl] = useState(editingListing?.image_url || '');
  const [servicePricingDetails, setServicePricingDetails] = useState(
    existingServiceDetails?.pricingDetails || existingServiceDetails?.pricing || ''
  );
  const [serviceCoverage, setServiceCoverage] = useState(existingServiceDetails?.coverage || '');
  const [serviceDuration, setServiceDuration] = useState(existingServiceDetails?.duration || '');
  const [serviceAdditionalInfo, setServiceAdditionalInfo] = useState(
    existingServiceDetails?.additionalInformation || legacyServiceAdditionalInfo
  );
  const [serviceMaxGuests, setServiceMaxGuests] = useState<number | ''>(
    editingListing?.listing_type === 'SERVICE' && editingListing.capacity > 0
      ? editingListing.capacity
      : ''
  );
  const existingServiceLocation = editingListing?.listing_type === 'SERVICE'
    ? (editingListing.location || '').trim()
    : '';
  const existingServiceLocationChoice = existingServiceLocation
    ? (existingServiceLocation.toLowerCase() === nyeriCountyLocation.toLowerCase()
      || nyeriLocationOptions.includes(existingServiceLocation)
      ? existingServiceLocation
      : 'OTHER')
    : '';
  const [serviceLocationChoice, setServiceLocationChoice] = useState(existingServiceLocationChoice);
  const [customServiceLocation, setCustomServiceLocation] = useState(
    existingServiceLocationChoice === 'OTHER'
      ? existingServiceLocation.replace(/, Nyeri County, Kenya$/i, '').trim()
      : ''
  );
  const [serviceAddress, setServiceAddress] = useState(
    editingListing?.listing_type === 'SERVICE' ? (editingListing.address || '') : ''
  );
  const [serviceAvailability, setServiceAvailability] = useState(existingServiceDetails?.availability || '');

  // Venue form fields
  const [venueName, setVenueName] = useState(editingListing?.title || '');
  const [venuePricingBasis, setVenuePricingBasis] = useState('');
  const [venueCategory, setVenueCategory] = useState<string>(
    existingCustomVenueCategory ? 'OTHER' : editingListing?.category || ''
  );
  const [customVenueCategory, setCustomVenueCategory] = useState(
    existingCustomVenueCategory ? editingListing?.category || '' : ''
  );
  const [venueDesc, setVenueDesc] = useState(editingListing?.description || '');
  const [venuePrice, setVenuePrice] = useState<number | ''>(editingListing?.price_per_day ?? '');
  const existingVenueLocation = editingListing?.listing_type === 'VENUE'
    ? (editingListing.location || '').trim()
    : '';
  const existingVenueLocationChoice = existingVenueLocation
    ? (existingVenueLocation.toLowerCase() === nyeriCountyLocation.toLowerCase()
      || nyeriLocationOptions.includes(existingVenueLocation)
      ? existingVenueLocation
      : 'OTHER')
    : '';
  const [venueLocationChoice, setVenueLocationChoice] = useState(existingVenueLocationChoice);
  const [customVenueLocation, setCustomVenueLocation] = useState(
    existingVenueLocationChoice === 'OTHER'
      ? existingVenueLocation.replace(/, Nyeri County, Kenya$/i, '').trim()
      : ''
  );
  const [venueAddress, setVenueAddress] = useState(
    editingListing?.listing_type === 'VENUE' ? (editingListing.address || '') : ''
  );
  const [venueCoverUrl, setVenueCoverUrl] = useState(editingListing?.image_url || '');
  const [venueCapacity, setVenueCapacity] = useState<number | ''>(editingListing?.capacity || '');
  const [venueLayout, setVenueLayout] = useState('');
  const [venueFacilities, setVenueFacilities] = useState(editingListing?.amenities?.join(', ') || '');
  const [venueEventTypes, setVenueEventTypes] = useState('');
  const [venueBookingDuration, setVenueBookingDuration] = useState('');
  const [venueAvailability, setVenueAvailability] = useState('');

  const resolveIds = async () => {
    let vendorId = currentVendorId;
    let ownerId = currentOwnerId;
    if (!vendorId && !ownerId && currentUserId) {
      try {
        const resp = await ApiService.requestRole(currentUserId, 'PROVIDER');
        if (resp) {
          vendorId = resp.vendor_profile?.id;
          ownerId = resp.venue_owner_profile?.id;
        }
      } catch (err) {
        console.error('Role resolution failed', err);
      }
    }
    return { vendorId, ownerId };
  };

  const handleServiceSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const category = serviceCategory === 'OTHER'
      ? customServiceCategory.trim()
      : serviceCategory;
    if (!serviceName.trim()) {
      toast.error('Please enter a service name.');
      return;
    }
    if (!category) {
      toast.error('Please enter a service category.');
      return;
    }
    if (!serviceMaxGuests || Number(serviceMaxGuests) <= 0) {
      toast.error('Please enter the maximum number of guests this service can support.');
      return;
    }
    if (servicePrice !== '' && Number(servicePrice) < 0) {
      toast.error('Starting price cannot be negative.');
      return;
    }
    if (!servicePricingDetails.trim()) {
      toast.error('Please add your pricing details.');
      return;
    }
    if (!serviceLocationChoice) {
      toast.error('Please select a service location.');
      return;
    }
    if (serviceLocationChoice === 'OTHER' && !customServiceLocation.trim()) {
      toast.error('Please enter the custom locality.');
      return;
    }
    if (serviceVerificationDocuments.length === 0 && !hasUploadedServiceVerificationDocument) {
      toast.error('Add at least one verification document for this service listing.');
      return;
    }
    const serviceLocation = serviceLocationChoice === 'OTHER'
      ? `${customServiceLocation.trim()}, Nyeri County, Kenya`
      : serviceLocationChoice;

    setIsSubmitting(true);
    try {
      const fullDescription = [
        serviceDesc.trim(),
        `Pricing Details:\n${servicePricingDetails.trim()}`,
        serviceCoverage.trim() ? `Service Coverage:\n${serviceCoverage.trim()}` : '',
        serviceAvailability ? `Availability: ${serviceAvailability}` : '',
        serviceDuration.trim() ? `Duration: ${serviceDuration.trim()}` : '',
        serviceMaxGuests ? `Max Guests Supported: ${serviceMaxGuests}` : '',
        serviceAdditionalInfo.trim()
          ? `Additional Information / Special Notes:\n${serviceAdditionalInfo.trim()}`
          : '',
      ].filter(Boolean).join('\n\n');

      const listingData = {
        listing_type: 'SERVICE' as const,
        title: serviceName.trim(),
        category,
        location: serviceLocation,
        address: serviceAddress.trim() || undefined,
        capacity: Number(serviceMaxGuests),
        price_per_day: servicePrice === '' ? 0 : Number(servicePrice),
        description: fullDescription,
        image_url: cleanImageUrl(serviceCoverUrl),
      };

      let listingId = persistedListingId;
      if (listingId) {
        await ApiService.updateVenue(listingId, listingData);
      } else {
        const { vendorId, ownerId } = await resolveIds();
        const createdListing = await ApiService.addVenue({ ...listingData, vendor: vendorId, owner: ownerId });
        listingId = createdListing.id;
        setPersistedListingId(createdListing.id);
      }

      await uploadListingVerificationDocuments(
        listingId,
        serviceVerificationDocuments,
        setServiceVerificationDocuments,
        setHasUploadedServiceVerificationDocument,
      );
      await persistPortfolio(listingId);
      toast.success(editingListing || persistedListingId ? 'Service listing updated.' : 'Service listing created and submitted for review!');
      onSuccess();
    } catch (err: any) {
      toast.error(err?.message || 'Failed to submit service listing.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleVenueSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const category = venueCategory === 'OTHER'
      ? customVenueCategory.trim()
      : venueCategory;
    if (!venueName.trim()) {
      toast.error('Please enter a venue name.');
      return;
    }
    if (!category) {
      toast.error('Please enter a venue category.');
      return;
    }
    if (!venuePrice || Number(venuePrice) <= 0) {
      toast.error('Please enter a valid starting price.');
      return;
    }
    if (!venueCapacity || Number(venueCapacity) <= 0) {
      toast.error('Please specify the maximum guest capacity.');
      return;
    }
    if (!venueLocationChoice) {
      toast.error('Please select a venue location.');
      return;
    }
    if (venueLocationChoice === 'OTHER' && !customVenueLocation.trim()) {
      toast.error('Please enter the custom locality.');
      return;
    }
    if (!editingListing && venueVerificationDocuments.length === 0 && !hasUploadedVenueVerificationDocument) {
      toast.error('Add at least one verification document for this venue listing.');
      return;
    }
    const venueLocation = venueLocationChoice === 'OTHER'
      ? `${customVenueLocation.trim()}, Nyeri County, Kenya`
      : venueLocationChoice;

    setIsSubmitting(true);
    try {
      const amenitiesList = venueFacilities
        ? venueFacilities.split(',').map((f) => f.trim()).filter(Boolean)
        : ['Parking', 'Restrooms', 'Security'];

      const fullDescription = editingListing ? venueDesc.trim() : [
        venueDesc.trim(),
        venueLayout ? `\n\nLayout & Spaces:\n${venueLayout.trim()}` : '',
        venueEventTypes ? `\n\nEvent Types Supported:\n${venueEventTypes.trim()}` : '',
        venueBookingDuration ? `\nBooking Duration / Setup: ${venueBookingDuration}` : '',
        `\nPricing Basis: ${venuePricingBasis}`,
        venueAvailability ? `\nAvailability: ${venueAvailability}` : '',
      ].filter(Boolean).join('');

      const listingData = {
        listing_type: 'VENUE' as const,
        title: venueName.trim(),
        category,
        location: venueLocation,
        address: venueAddress.trim() || undefined,
        capacity: Number(venueCapacity),
        price_per_day: Number(venuePrice),
        price_per_hour: Math.round(Number(venuePrice) / 8),
        description: fullDescription,
        amenities: amenitiesList,
        image_url: cleanImageUrl(venueCoverUrl),
      };

      let listingId = persistedListingId;
      if (listingId) {
        await ApiService.updateVenue(listingId, listingData);
      } else {
        const { vendorId, ownerId } = await resolveIds();
        const createdListing = await ApiService.addVenue({ ...listingData, owner: ownerId, vendor: vendorId });
        listingId = createdListing.id;
        setPersistedListingId(createdListing.id);
      }

      await uploadListingVerificationDocuments(
        listingId,
        venueVerificationDocuments,
        setVenueVerificationDocuments,
        setHasUploadedVenueVerificationDocument,
      );
      await persistPortfolio(listingId);
      toast.success(editingListing || persistedListingId ? 'Venue listing updated.' : 'Venue listing created and submitted for review!');
      onSuccess();
    } catch (err: any) {
      toast.error(err?.message || 'Failed to submit venue listing.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="create-listing-page-container">
      {/* Top Breadcrumb & Switcher Bar */}
      <div className="create-listing-header-row">
        <div className={activeMode === 'service' ? 'universal-service-page-heading' : undefined}>
          <button onClick={onBack} className="btn-back-link">
            <ArrowLeft size={16} /> Back to My Listings
          </button>
          <div className="universal-service-page-title-row">
            {activeMode === 'service' && (
              <div className="universal-service-page-icon" aria-hidden="true">
                <Wrench size={34} />
              </div>
            )}
            <div>
              <h1 className="create-listing-main-title">
                {activeMode === 'service'
                  ? editingListing ? 'Edit a Service' : 'Add a Service'
                  : 'Create a New Listing'}
              </h1>
              <p className="create-listing-main-subtitle">
                {activeMode === 'service'
                  ? 'Tell customers about your service and what makes it special.'
                  : 'Describe what you offer — add the details that fit your listing.'}
              </p>
            </div>
          </div>
        </div>

        {/* Switcher buttons matching screenshot */}
        {!editingListing && (
          <div className="listing-type-toggle-pill">
          <button
            type="button"
            className={`toggle-option-btn ${activeMode === 'service' ? 'active' : ''}`}
            onClick={() => setActiveMode('service')}
          >
            <Wrench size={16} /> Service
          </button>
          <button
            type="button"
            className={`toggle-option-btn ${activeMode === 'venue' ? 'active' : ''}`}
            onClick={() => setActiveMode('venue')}
          >
            <Building2 size={16} /> Venue
          </button>
          </div>
        )}
      </div>

      {/* Display Single Dedicated Form Card depending on selected mode (Service vs Venue) */}
      <div
        className="create-listing-single-container"
        style={{ maxWidth: activeMode === 'service' ? '1200px' : '820px', width: '100%' }}
      >
        
        {/* ================= ADD A SERVICE ================= */}
        {activeMode === 'service' && (
          <div className="listing-form-card featured-card universal-service-form">
            <form onSubmit={handleServiceSubmit} className="listing-form-body universal-service-form-body">
              <div className="universal-service-content-grid">
                <div className="universal-service-main-column">
              <section className="universal-service-section">
                <div className="universal-service-section-heading">
                  <span>1</span>
                  <h3>Basic Information</h3>
                </div>
                <div className="listing-field-row-split">
                  <div className="listing-field-group">
                    <label className="listing-field-label" htmlFor="service-name">Service Name *</label>
                    <input
                      id="service-name"
                      type="text"
                      required
                      className="listing-input"
                      placeholder="e.g. Event planning, Catering, Makeup..."
                      value={serviceName}
                      onChange={(event) => setServiceName(event.target.value)}
                    />
                  </div>

                  <div className="listing-field-group">
                    <label className="listing-field-label" htmlFor="service-category">Service Category *</label>
                    <div className="listing-select-wrapper">
                      <select
                        id="service-category"
                        required
                        className="listing-select"
                        value={serviceCategory}
                        onChange={(event) => {
                          setServiceCategory(event.target.value);
                          if (event.target.value !== 'OTHER') setCustomServiceCategory('');
                        }}
                      >
                        <option value="">Select a service category</option>
                        <option value="PHOTOGRAPHY">Photography &amp; Videography</option>
                        <option value="CATERING">Catering &amp; Bar Service</option>
                        <option value="DECORATION">Event Decoration &amp; Styling</option>
                        <option value="ENTERTAINMENT">DJ &amp; Entertainment</option>
                        <option value="PLANNING">Event Planning &amp; Coordination</option>
                        <option value="SOUND">Sound &amp; Lighting Equipment</option>
                        <option value="OTHER">Other</option>
                      </select>
                      <ChevronDown className="select-chevron" size={16} />
                    </div>
                    {serviceCategory === 'OTHER' && (
                      <input
                        type="text"
                        required
                        maxLength={100}
                        className="listing-input"
                        placeholder="Enter any service category, such as Baking or Makeup"
                        value={customServiceCategory}
                        onChange={(event) => setCustomServiceCategory(event.target.value)}
                      />
                    )}
                  </div>
                </div>

                <div className="listing-field-group">
                  <div className="field-label-with-counter">
                    <label className="listing-field-label" htmlFor="service-description">Service Description *</label>
                    <span className="field-char-count">{serviceDesc.length}/1000</span>
                  </div>
                  <textarea
                    id="service-description"
                    required
                    rows={3}
                    maxLength={1000}
                    className="listing-textarea"
                    placeholder="Describe your service, experience and what makes it special..."
                    value={serviceDesc}
                    onChange={(event) => setServiceDesc(event.target.value)}
                  />
                </div>
              </section>

              <section className="universal-service-section">
                <div className="universal-service-section-heading">
                  <span>2</span>
                  <h3>Flexible Pricing Details</h3>
                </div>
                <div className="listing-field-group" style={{ maxWidth: '440px' }}>
                  <label className="listing-field-label" htmlFor="service-starting-price">Starting Price (KES) <span className="universal-service-optional">(Optional)</span></label>
                  <input
                    id="service-starting-price"
                    type="number"
                    min="0"
                    step="0.01"
                    className="listing-input"
                    placeholder="e.g. 5,000"
                    value={servicePrice}
                    onChange={(event) => setServicePrice(event.target.value === '' ? '' : Number(event.target.value))}
                  />
                </div>
                <div className="listing-field-group">
                  <div className="field-label-with-counter">
                    <label className="listing-field-label" htmlFor="service-pricing-details">Pricing Details *</label>
                    <span className="field-char-count">{servicePricingDetails.length}/1000</span>
                  </div>
                  <textarea
                    id="service-pricing-details"
                    required
                    rows={4}
                    maxLength={1000}
                    className="listing-textarea"
                    placeholder="Explain your prices, rates, packages, quantities, customization costs or payment arrangements in your own way..."
                    value={servicePricingDetails}
                    onChange={(event) => setServicePricingDetails(event.target.value)}
                  />
                </div>
                <div className="listing-info-pill">
                  <Info size={16} className="info-icon" />
                  <span><strong>Tip:</strong> List different packages, price ranges, special offers or quote arrangements in your own format.</span>
                </div>
              </section>

              <section className="universal-service-section">
                <div className="universal-service-section-heading">
                  <span>3</span>
                  <h3>Service Coverage</h3>
                </div>
                <div className="listing-field-row-split">
                  <div className="listing-field-group">
                    <label className="listing-field-label" htmlFor="service-location">Primary Service Location *</label>
                    <div className="listing-select-wrapper">
                      <select
                        id="service-location"
                        required
                        className="listing-select"
                        value={serviceLocationChoice}
                        onChange={(event) => setServiceLocationChoice(event.target.value)}
                      >
                        <option value="">Select a service location</option>
                        <option value={nyeriCountyLocation}>{nyeriCountyLocation}</option>
                        {nyeriLocationOptions.map((location) => (
                          <option key={location} value={location}>{location}</option>
                        ))}
                        <option value="OTHER">Other locality</option>
                      </select>
                      <ChevronDown className="select-chevron" size={16} />
                    </div>
                    {serviceLocationChoice === 'OTHER' && (
                      <input
                        type="text"
                        required
                        className="listing-input"
                        placeholder="Enter your Nyeri County locality"
                        value={customServiceLocation}
                        onChange={(event) => setCustomServiceLocation(event.target.value)}
                      />
                    )}
                  </div>
                  <div className="listing-field-group">
                    <label className="listing-field-label" htmlFor="service-coverage-area">Other Areas Covered <span className="universal-service-optional">(Optional)</span></label>
                    <input
                      id="service-coverage-area"
                      type="text"
                      className="listing-input"
                      placeholder="e.g. Nyeri town and nearby areas"
                      value={serviceCoverage}
                      onChange={(event) => setServiceCoverage(event.target.value)}
                    />
                  </div>
                </div>

                <div className="listing-field-row-split">
                  <div className="listing-field-group">
                    <label className="listing-field-label" htmlFor="service-capacity">Maximum Guests or Customers per Booking *</label>
                    <input
                      id="service-capacity"
                      type="number"
                      required
                      min="1"
                      className="listing-input"
                      placeholder="Enter maximum capacity"
                      value={serviceMaxGuests}
                      onChange={(event) => setServiceMaxGuests(event.target.value === '' ? '' : Number(event.target.value))}
                    />
                  </div>
                  <div className="listing-field-group">
                    <label className="listing-field-label" htmlFor="service-address">Detailed Address <span className="universal-service-optional">(Optional)</span></label>
                    <input
                      id="service-address"
                      type="text"
                      className="listing-input"
                      placeholder="Street address or business location"
                      value={serviceAddress}
                      onChange={(event) => setServiceAddress(event.target.value)}
                    />
                  </div>
                </div>
              </section>

              <section className="universal-service-section">
                <div className="universal-service-section-heading">
                  <span>4</span>
                  <h3>Availability &amp; Additional Information</h3>
                </div>
                <div className="listing-field-row-split">
                  <div className="listing-field-group">
                    <label className="listing-field-label" htmlFor="service-availability">Availability *</label>
                    <div className="listing-select-wrapper">
                      <select
                        id="service-availability"
                        required={!editingListing}
                        className="listing-select"
                        value={serviceAvailability}
                        onChange={(event) => setServiceAvailability(event.target.value)}
                      >
                        <option value="">Select availability</option>
                        <option value="Weekdays & Weekends (Flexible)">Weekdays &amp; Weekends (Flexible)</option>
                        <option value="Weekends Only">Weekends Only</option>
                        <option value="Weekdays Only">Weekdays Only</option>
                        <option value="Available on Request">Available on Request</option>
                      </select>
                      <ChevronDown className="select-chevron" size={16} />
                    </div>
                  </div>
                  <div className="listing-field-group">
                    <label className="listing-field-label" htmlFor="service-duration">Service Duration <span className="universal-service-optional">(Optional)</span></label>
                    <input
                      id="service-duration"
                      type="text"
                      className="listing-input"
                      placeholder="e.g. 2 hours, half day"
                      value={serviceDuration}
                      onChange={(event) => setServiceDuration(event.target.value)}
                    />
                  </div>
                </div>
                <div className="listing-field-group">
                  <div className="field-label-with-counter">
                    <label className="listing-field-label" htmlFor="service-additional-info">Additional Information / Special Notes <span className="universal-service-optional">(Optional)</span></label>
                    <span className="field-char-count">{serviceAdditionalInfo.length}/1000</span>
                  </div>
                  <textarea
                    id="service-additional-info"
                    rows={3}
                    maxLength={1000}
                    className="listing-textarea"
                    placeholder="Tell customers anything unique about your business that other fields do not capture..."
                    value={serviceAdditionalInfo}
                    onChange={(event) => setServiceAdditionalInfo(event.target.value)}
                  />
                </div>
              </section>

              <section className="universal-service-section">
                <div className="universal-service-section-heading">
                  <span>5</span>
                  <h3>Images &amp; Portfolio</h3>
                </div>
                <div className="universal-service-image-cards">
                  <div className="universal-service-image-card">
                    <div className="universal-service-image-card-heading">
                      <div className="universal-service-image-card-icon"><ImagePlus size={27} /></div>
                      <div>
                        <h4>Service Cover Image</h4>
                        <p>Show customers what your service looks like.</p>
                      </div>
                    </div>
                    {serviceCoverUrl && (
                      <img className="universal-service-cover-preview" src={cleanImageUrl(serviceCoverUrl)} alt="Service cover preview" />
                    )}
                    <div className="universal-service-image-row">
                      <input
                        id="service-cover-url"
                        type="url"
                        className="listing-input"
                        aria-label="Service cover image URL"
                        placeholder="Paste an image URL (optional)"
                        value={serviceCoverUrl}
                        onChange={(event) => setServiceCoverUrl(event.target.value)}
                      />
                      <label className="universal-service-upload-button">
                        Upload Image
                        <input
                          type="file"
                          accept="image/*"
                          hidden
                          onChange={async (event) => {
                            const file = event.target.files?.[0];
                            if (!file) return;
                            const url = await ApiService.uploadImage(file);
                            if (url) {
                              setServiceCoverUrl(url);
                              toast.success('Service image uploaded successfully!');
                            } else {
                              toast.error('Failed to upload image.');
                            }
                          }}
                        />
                      </label>
                    </div>
                  </div>
                  <div className="universal-service-portfolio-card">{portfolioSection}</div>
                </div>
              </section>

              <ListingVerificationDocuments
                documents={serviceVerificationDocuments}
                onChange={setServiceVerificationDocuments}
                disabled={isSubmitting}
              />
              </div>
              <aside className="universal-service-tips" aria-label="Service listing tips">
                <div className="universal-service-tips-heading">
                  <Lightbulb size={24} />
                  <h3>Quick Tips</h3>
                </div>
                <ul className="universal-service-tips-list">
                  <li><CheckCircle2 size={19} />Write a clear and attractive description.</li>
                  <li><CheckCircle2 size={19} />Explain your pricing in your own way.</li>
                  <li><CheckCircle2 size={19} />Add high-quality photos of your work.</li>
                  <li><CheckCircle2 size={19} />Highlight what makes your service unique.</li>
                </ul>
                <div className="universal-service-popular">
                  <h4>Popular Services</h4>
                  <div className="universal-service-chips">
                    {['Catering', 'Photography', 'Baking', 'Makeup', 'Decoration', 'Entertainment', 'And more...'].map(service => (
                      <span key={service}>{service}</span>
                    ))}
                  </div>
                </div>
                <div className="universal-service-tips-art" aria-hidden="true">
                  <Sparkles size={21} />
                  <div className="universal-service-tips-art-icon"><Wrench size={46} /></div>
                  <span>Showcase your work</span>
                </div>
              </aside>
            </div>
            <div className="universal-service-submit-bar">
              <div className="universal-service-submit-note">
                <CheckCircle2 size={25} />
                <span>{editingListing
                  ? 'Your service changes will be reviewed before they go live on LOCYFY.'
                  : 'Your service will be reviewed before it goes live on LOCYFY.'}</span>
              </div>
              <button type="submit" disabled={isSubmitting} className="btn-listing-submit">
                <Send size={17} />
                {isSubmitting ? (editingListing ? 'Saving...' : 'Submitting...') : (editingListing ? 'Save Changes' : 'Submit for Review')}
                <ArrowRight size={17} />
              </button>
            </div>
          </form>
        </div>
        )}

        {/* ================= ADD A VENUE ================= */}
        {activeMode === 'venue' && (
        <div className="listing-form-card featured-card">
          <div className="listing-card-header">
            <div className="listing-card-icon-bubble mint">
              <Building2 size={22} />
            </div>
            <div>
              <h2 className="listing-card-title">{editingListing ? 'Edit Venue Listing' : 'Add a Venue'}</h2>
              <p className="listing-card-subtitle">
                Showcase your space and help customers plan their events.
              </p>
            </div>
          </div>

          <form onSubmit={handleVenueSubmit} className="listing-form-body">
            {/* Venue Name & Pricing Basis */}
            <div className="listing-field-row-split">
              <div className="listing-field-group">
                <label className="listing-field-label">Venue Name *</label>
                <input
                  type="text"
                  required
                  className="listing-input"
                  placeholder="e.g. Garden View Hall, Riverside Gardens..."
                  value={venueName}
                  onChange={(e) => setVenueName(e.target.value)}
                />
              </div>

              <div className="listing-field-group">
                <label className="listing-field-label">Pricing Basis *</label>
                <div className="listing-select-wrapper">
                  <select
                    required={!editingListing}
                    className="listing-select"
                    value={venuePricingBasis}
                    onChange={(e) => setVenuePricingBasis(e.target.value)}
                  >
                    <option value="">Select a pricing basis</option>
                    <option value="Per Day">Per Day</option>
                    <option value="Per Hour">Per Hour</option>
                    <option value="Per Guest">Per Guest</option>
                    <option value="Weekend Rate">Weekend Rate</option>
                  </select>
                  <ChevronDown className="select-chevron" size={16} />
                </div>
              </div>
            </div>

            {/* Venue Category */}
            <div className="listing-field-group">
              <label className="listing-field-label">Venue Category *</label>
              <div className="listing-select-wrapper">
                <select
                  required
                  className="listing-select"
                  value={venueCategory}
                  onChange={(e) => setVenueCategory(e.target.value)}
                >
                  <option value="">Select a venue category</option>
                  <option value="WEDDING">Wedding Gardens & Halls</option>
                  <option value="CONFERENCE">Conference & Corporate Centers</option>
                  <option value="BIRTHDAY">Birthday & Private Party Venues</option>
                  <option value="OUTDOOR">Outdoor & Picnic Grounds</option>
                  <option value="PARTY">Nightlife & Celebration Spaces</option>
                  <option value="EXHIBITION">Exhibition & Trade Halls</option>
                  <option value="OTHER">Other</option>
                </select>
                <ChevronDown className="select-chevron" size={16} />
              </div>
              {venueCategory === 'OTHER' && (
                <input
                  type="text"
                  required
                  maxLength={100}
                  className="listing-input"
                  placeholder="Type your venue category"
                  value={customVenueCategory}
                  onChange={(e) => setCustomVenueCategory(e.target.value)}
                  style={{ marginTop: '8px' }}
                />
              )}
            </div>

            {/* Description */}
            <div className="listing-field-group">
              <div className="field-label-with-counter">
                <label className="listing-field-label">Description *</label>
                <span className="field-char-count">{venueDesc.length}/1000</span>
              </div>
              <textarea
                required
                rows={3}
                maxLength={1000}
                className="listing-textarea"
                placeholder="Describe your venue, space, and what makes it special..."
                value={venueDesc}
                onChange={(e) => setVenueDesc(e.target.value)}
              />
            </div>

            {/* Starting Price & Location / Address */}
            <div className="listing-field-row-split">
              <div className="listing-field-group">
                <label className="listing-field-label">Starting Price (KES) *</label>
                <input
                  type="number"
                  required
                  min="1"
                  className="listing-input"
                  placeholder="e.g. 20000"
                  value={venuePrice}
                  onChange={(e) => setVenuePrice(e.target.value === '' ? '' : Number(e.target.value))}
                />
              </div>

              <div className="listing-field-group">
                <label className="listing-field-label">Location / Town *</label>
                <select
                  required
                  className="listing-input"
                  value={venueLocationChoice}
                  onChange={(e) => setVenueLocationChoice(e.target.value)}
                >
                  <option value="">Select a venue location</option>
                  <option value={nyeriCountyLocation}>{nyeriCountyLocation}</option>
                  {nyeriLocationOptions.map((location) => (
                    <option key={location} value={location}>{location}</option>
                  ))}
                  <option value="OTHER">Other locality</option>
                </select>
                {venueLocationChoice === 'OTHER' && (
                  <input
                    type="text"
                    required
                    className="listing-input"
                    placeholder="Enter custom locality"
                    value={customVenueLocation}
                    onChange={(e) => setCustomVenueLocation(e.target.value)}
                    style={{ marginTop: '8px' }}
                  />
                )}
                <input
                  type="text"
                  className="listing-input"
                  placeholder="Detailed street address (optional)"
                  value={venueAddress}
                  onChange={(e) => setVenueAddress(e.target.value)}
                  style={{ marginTop: '8px' }}
                />
              </div>
            </div>

            {/* Venue Cover Image URL */}
            <div className="listing-field-group">
              <label className="listing-field-label">Venue Cover Image (Optional)</label>
              <div style={{ display: 'flex', gap: '8px' }}>
                <input
                  type="url"
                  className="listing-input"
                  placeholder="https://example.com/venue-photo.jpg or upload file"
                  value={venueCoverUrl}
                  onChange={(e) => setVenueCoverUrl(e.target.value)}
                  style={{ flex: 1 }}
                />
                <label style={{ background: '#f1f5f9', color: '#0d8a73', border: '1px solid #cbd5e1', padding: '10px 14px', borderRadius: '8px', fontWeight: 700, fontSize: '0.82rem', cursor: 'pointer', whiteSpace: 'nowrap', display: 'flex', alignItems: 'center' }}>
                  Upload File
                  <input
                    type="file"
                    accept="image/*"
                    style={{ display: 'none' }}
                    onChange={async (e) => {
                      if (e.target.files && e.target.files[0]) {
                        const url = await ApiService.uploadImage(e.target.files[0]);
                        if (url) {
                          setVenueCoverUrl(url);
                          toast.success('Venue image uploaded successfully!');
                        } else {
                          toast.error('Failed to upload image.');
                        }
                      }
                    }}
                  />
                </label>
              </div>
            </div>

            {portfolioSection}

            <ListingVerificationDocuments
              documents={venueVerificationDocuments}
              onChange={setVenueVerificationDocuments}
              disabled={isSubmitting}
            />

            {/* Maximum Guest Capacity & Available Spaces / Layout Details */}
            <div className="listing-field-row-split">
              <div className="listing-field-group">
                <label className="listing-field-label">Maximum Guest Capacity *</label>
                <input
                  type="number"
                  required
                  min="1"
                  className="listing-input"
                  placeholder="Enter maximum guests"
                  value={venueCapacity}
                  onChange={(e) => setVenueCapacity(e.target.value === '' ? '' : Number(e.target.value))}
                />
              </div>

              <div className="listing-field-group">
                <label className="listing-field-label">Available Spaces / Layout Details</label>
                <input
                  type="text"
                  className="listing-input"
                  placeholder="e.g. Indoor hall, outdoor area, multiple rooms..."
                  value={venueLayout}
                  onChange={(e) => setVenueLayout(e.target.value)}
                />
              </div>
            </div>

            {/* Facilities & Amenities */}
            <div className="listing-field-group">
              <div className="field-label-with-counter">
                <label className="listing-field-label">Facilities & Amenities</label>
                <span className="field-char-count">{venueFacilities.length}/500</span>
              </div>
              <textarea
                rows={2}
                maxLength={500}
                className="listing-textarea"
                placeholder="e.g. Parking, Wi-Fi, kitchen, accessibility..."
                value={venueFacilities}
                onChange={(e) => setVenueFacilities(e.target.value)}
              />
            </div>

            {/* Event Types Supported & Booking Duration / Setup Time */}
            <div className="listing-field-row-split">
              <div className="listing-field-group">
                <label className="listing-field-label">Event Types Supported *</label>
                <input
                  type="text"
                  required={!editingListing}
                  className="listing-input"
                  placeholder="e.g. Weddings, Birthdays, Corporate Events..."
                  value={venueEventTypes}
                  onChange={(e) => setVenueEventTypes(e.target.value)}
                />
              </div>

              <div className="listing-field-group">
                <label className="listing-field-label">Booking Duration / Setup Time</label>
                <input
                  type="text"
                  className="listing-input"
                  placeholder="e.g. 6 hours (includes setup)"
                  value={venueBookingDuration}
                  onChange={(e) => setVenueBookingDuration(e.target.value)}
                />
              </div>
            </div>

            {/* Availability */}
            <div className="listing-field-group">
              <label className="listing-field-label">Availability *</label>
              <div className="listing-select-wrapper">
                <select
                  required={!editingListing}
                  className="listing-select"
                  value={venueAvailability}
                  onChange={(e) => setVenueAvailability(e.target.value)}
                >
                  <option value="">Select availability</option>
                  <option value="Available All Days (Subject to advance booking)">Available All Days (Subject to advance booking)</option>
                  <option value="Weekends Only">Weekends Only</option>
                  <option value="Weekdays Only">Weekdays Only</option>
                  <option value="Seasonal / Select Dates">Seasonal / Select Dates</option>
                </select>
                <ChevronDown className="select-chevron" size={16} />
              </div>
            </div>

            {/* Info notice pill */}
            <div className="listing-info-pill">
              <Info size={16} className="info-icon" />
              <span>Provide accurate and complete details so customers can make the right choice.</span>
            </div>

            {/* Action buttons */}
            <div className="listing-card-actions">
              <button
                type="submit"
                disabled={isSubmitting}
                className="btn-listing-submit"
              >
                {isSubmitting ? (editingListing ? 'Saving...' : 'Submitting...') : (editingListing ? 'Save Changes' : 'Submit for Review')}
              </button>
            </div>
          </form>
        </div>
        )}

      </div>
    </div>
  );
};
