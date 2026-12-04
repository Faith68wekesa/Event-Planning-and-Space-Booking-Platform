from django.db.models import Q


NYERI_COUNTY_LOCATION = 'Nyeri County, Kenya'

NYERI_COUNTY_LOCATION_OPTIONS = (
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
)

NYERI_COUNTY_LOCATION_ALIASES = (
    'Nyeri',
    'Nyeri County',
    'Nyeri, Kenya',
    NYERI_COUNTY_LOCATION,
    'Nyeri Town',
    'Nyeri Town, Kenya',
    'Karatina',
    'Karatina, Kenya',
    'Karatina, Nyeri County',
    'Othaya',
    'Othaya, Kenya',
    'Othaya, Nyeri County',
    'Mukurweini',
    'Mukurweini, Kenya',
    'Mukurweini, Nyeri County',
    'Mathira',
    'Mathira, Nyeri County',
    'Tetu',
    'Tetu, Nyeri County',
    'Kieni',
    'Kieni, Nyeri County',
    'Naro Moru',
    'Naro Moru, Kenya',
    'Naro Moru, Nyeri County',
    'Mweiga',
    'Mweiga, Kenya',
    'Mweiga, Nyeri County',
    'Kiganjo',
    'Kiganjo, Kenya',
    'Kiganjo, Nyeri County',
)


def is_nyeri_county_location(location):
    if not isinstance(location, str):
        return False
    value = location.strip()
    if not value:
        return False
    if value.casefold() in {alias.casefold() for alias in NYERI_COUNTY_LOCATION_ALIASES}:
        return True
    if value.casefold() in {option.casefold() for option in NYERI_COUNTY_LOCATION_OPTIONS}:
        return True
    return value.casefold().endswith(', nyeri county, kenya')


def nyeri_county_location_filter():
    location_filter = Q()
    for alias in NYERI_COUNTY_LOCATION_ALIASES:
        location_filter |= Q(location__iexact=alias)
    for locality in NYERI_COUNTY_LOCATION_OPTIONS:
        location_filter |= Q(location__iexact=locality)
    location_filter |= Q(location__iendswith=', Nyeri County, Kenya')
    return location_filter
