export const VIETNAM_PROVINCES = [
  'TP. Hồ Chí Minh',
  'Hà Nội',
  'Đà Nẵng',
  'Hải Phòng',
  'Cần Thơ',
  'Thừa Thiên Huế',
  'An Giang',
  'Bà Rịa - Vũng Tàu',
  'Bắc Giang',
  'Bắc Kạn',
  'Bạc Liêu',
  'Bắc Ninh',
  'Bến Tre',
  'Bình Định',
  'Bình Dương',
  'Bình Phước',
  'Bình Thuận',
  'Cà Mau',
  'Cao Bằng',
  'Đắk Lắk',
  'Đắk Nông',
  'Điện Biên',
  'Đồng Nai',
  'Đồng Tháp',
  'Gia Lai',
  'Hà Giang',
  'Hà Nam',
  'Hà Tĩnh',
  'Hải Dương',
  'Hậu Giang',
  'Hòa Bình',
  'Hưng Yên',
  'Khánh Hòa',
  'Kiên Giang',
  'Kon Tum',
  'Lai Châu',
  'Lâm Đồng',
  'Lạng Sơn',
  'Lào Cai',
  'Long An',
  'Nam Định',
  'Nghệ An',
  'Ninh Bình',
  'Ninh Thuận',
  'Phú Thọ',
  'Phú Yên',
  'Quảng Bình',
  'Quảng Nam',
  'Quảng Ngãi',
  'Quảng Ninh',
  'Quảng Trị',
  'Sóc Trăng',
  'Sơn La',
  'Tây Ninh',
  'Thái Bình',
  'Thái Nguyên',
  'Thanh Hóa',
  'Tiền Giang',
  'Trà Vinh',
  'Tuyên Quang',
  'Vĩnh Long',
  'Vĩnh Phúc',
  'Yên Bái',
] as const;

export type VietnamProvince = (typeof VIETNAM_PROVINCES)[number];

const ZONE_ONE_PROVINCES = new Set<string>(['TP. Hồ Chí Minh', 'Hà Nội']);
const HIGH_REGISTRATION_PROVINCES = new Set<string>([
  'TP. Hồ Chí Minh',
  'Hà Nội',
  'Đà Nẵng',
  'Hải Phòng',
  'Cần Thơ',
  'Thừa Thiên Huế',
]);

function normalizeKey(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
    .replace(/[-_./]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const PROVINCE_LOOKUP = new Map<string, VietnamProvince>();
for (const province of VIETNAM_PROVINCES) {
  const key = normalizeKey(province);
  PROVINCE_LOOKUP.set(key, province);
  PROVINCE_LOOKUP.set(key.replace(/^tp\s+/, ''), province);
  PROVINCE_LOOKUP.set(key.replace(/^(tinh|thanh pho)\s+/, ''), province);
}
PROVINCE_LOOKUP.set('hcm', 'TP. Hồ Chí Minh');
PROVINCE_LOOKUP.set('tp hcm', 'TP. Hồ Chí Minh');
PROVINCE_LOOKUP.set('tphcm', 'TP. Hồ Chí Minh');
PROVINCE_LOOKUP.set('ho chi minh city', 'TP. Hồ Chí Minh');
PROVINCE_LOOKUP.set('sai gon', 'TP. Hồ Chí Minh');
PROVINCE_LOOKUP.set('saigon', 'TP. Hồ Chí Minh');
PROVINCE_LOOKUP.set('hn', 'Hà Nội');
PROVINCE_LOOKUP.set('tp ha noi', 'Hà Nội');
PROVINCE_LOOKUP.set('thanh pho ha noi', 'Hà Nội');
PROVINCE_LOOKUP.set('hanoi', 'Hà Nội');
PROVINCE_LOOKUP.set('tp da nang', 'Đà Nẵng');
PROVINCE_LOOKUP.set('thanh pho da nang', 'Đà Nẵng');
PROVINCE_LOOKUP.set('tp hai phong', 'Hải Phòng');
PROVINCE_LOOKUP.set('thanh pho hai phong', 'Hải Phòng');
PROVINCE_LOOKUP.set('tp can tho', 'Cần Thơ');
PROVINCE_LOOKUP.set('thanh pho can tho', 'Cần Thơ');
PROVINCE_LOOKUP.set('hue', 'Thừa Thiên Huế');
PROVINCE_LOOKUP.set('tp hue', 'Thừa Thiên Huế');
PROVINCE_LOOKUP.set('thanh pho hue', 'Thừa Thiên Huế');
PROVINCE_LOOKUP.set('ba ria vung tau', 'Bà Rịa - Vũng Tàu');
PROVINCE_LOOKUP.set('brvt', 'Bà Rịa - Vũng Tàu');

export function resolveCanonicalProvince(input: unknown): unknown {
  if (typeof input !== 'string') return input;
  const trimmed = input.trim();
  if (!trimmed) return trimmed;
  return PROVINCE_LOOKUP.get(normalizeKey(trimmed)) ?? trimmed;
}

export function getProvinceFeeZone(canonicalProvince: string): {
  isZoneOne: boolean;
  isHighRegistrationArea: boolean;
} {
  return {
    isZoneOne: ZONE_ONE_PROVINCES.has(canonicalProvince),
    isHighRegistrationArea: HIGH_REGISTRATION_PROVINCES.has(canonicalProvince),
  };
}
