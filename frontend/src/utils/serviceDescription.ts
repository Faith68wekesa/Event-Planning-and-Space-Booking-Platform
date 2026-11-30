type ServiceDescriptionField = 'inclusions' | 'eventTypes' | 'equipment' | 'pricing' | 'duration' | 'maxGuests' | 'availability';

export interface ParsedServiceDescription {
  about: string;
  inclusions: string;
  eventTypes: string;
  equipment: string;
  pricing: string;
  duration: string;
  maxGuests: string;
  availability: string;
}

const SERVICE_DESCRIPTION_MARKERS: { key: ServiceDescriptionField; pattern: RegExp }[] = [
  { key: 'inclusions', pattern: /What['’]s Included(?:\s*\/\s*Package Details)?\s*:/i },
  { key: 'eventTypes', pattern: /(?:Supported Event Types|Event Types Supported)\s*:/i },
  { key: 'equipment', pattern: /Special Equipment\s*(?:&|and)\s*Capabilities\s*:/i },
  { key: 'pricing', pattern: /Pricing Basis\s*:/i },
  { key: 'duration', pattern: /Duration\s*:/i },
  { key: 'maxGuests', pattern: /Max(?:imum)? Guests Supported\s*:/i },
  { key: 'availability', pattern: /Availability\s*:/i },
];

export const parseServiceDescription = (description: string): ParsedServiceDescription => {
  const parsed: ParsedServiceDescription = {
    about: '',
    inclusions: '',
    eventTypes: '',
    equipment: '',
    pricing: '',
    duration: '',
    maxGuests: '',
    availability: '',
  };
  const markers = SERVICE_DESCRIPTION_MARKERS.flatMap(({ key, pattern }) => {
    const match = pattern.exec(description);
    return match
      ? [{ key, start: match.index, valueStart: match.index + match[0].length }]
      : [];
  }).sort((left, right) => left.start - right.start);

  parsed.about = description
    .slice(0, markers[0]?.start ?? description.length)
    .trim()
    .replace(/[\s,:;]+$/, '');

  markers.forEach((marker, index) => {
    const nextMarker = markers[index + 1];
    parsed[marker.key] = description
      .slice(marker.valueStart, nextMarker?.start ?? description.length)
      .trim()
      .replace(/^[\s,:;]+|[\s,;]+$/g, '');
  });

  return parsed;
};

export const splitServiceList = (value: string): string[] => value
  .split(/\r?\n|[,;]/)
  .map(item => item.replace(/^[\s•-]+/, '').trim())
  .filter(Boolean);
