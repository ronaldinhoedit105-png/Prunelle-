import { parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js';

export interface CountryDialInfo {
  iso: string;
  name: string;
  region: string;
  dialCode: string; // digits only, e.g. "243"
  flag: string;
  priority?: number; // higher wins on shared dial codes like +1, +44, +7
}

export const WORLD_COUNTRIES: CountryDialInfo[] = [
  { iso: 'CD', name: 'RD Congo', region: 'Afrique centrale', dialCode: '243', flag: '🇨🇩', priority: 10 },
  { iso: 'FR', name: 'France', region: 'Europe occidentale', dialCode: '33', flag: '🇫🇷', priority: 10 },
  { iso: 'BE', name: 'Belgique', region: 'Europe occidentale', dialCode: '32', flag: '🇧🇪', priority: 10 },
  { iso: 'CH', name: 'Suisse', region: 'Europe occidentale', dialCode: '41', flag: '🇨🇭', priority: 10 },
  { iso: 'CA', name: 'Canada', region: 'Amérique du Nord', dialCode: '1', flag: '🇨🇦', priority: 8 },
  { iso: 'US', name: 'États-Unis', region: 'Amérique du Nord', dialCode: '1', flag: '🇺🇸', priority: 10 },
  { iso: 'CI', name: "Côte d'Ivoire", region: "Afrique de l'Ouest", dialCode: '225', flag: '🇨🇮' },
  { iso: 'SN', name: 'Sénégal', region: "Afrique de l'Ouest", dialCode: '221', flag: '🇸🇳' },
  { iso: 'CM', name: 'Cameroun', region: 'Afrique centrale', dialCode: '237', flag: '🇨🇲' },
  { iso: 'CG', name: 'Congo-Brazzaville', region: 'Afrique centrale', dialCode: '242', flag: '🇨🇬' },
  { iso: 'GA', name: 'Gabon', region: 'Afrique centrale', dialCode: '241', flag: '🇬🇦' },
  { iso: 'MA', name: 'Maroc', region: 'Afrique du Nord', dialCode: '212', flag: '🇲🇦', priority: 10 },
  { iso: 'DZ', name: 'Algérie', region: 'Afrique du Nord', dialCode: '213', flag: '🇩🇿' },
  { iso: 'TN', name: 'Tunisie', region: 'Afrique du Nord', dialCode: '216', flag: '🇹🇳' },
  { iso: 'GB', name: 'Royaume-Uni', region: 'Europe du Nord', dialCode: '44', flag: '🇬🇧', priority: 10 },
  { iso: 'DE', name: 'Allemagne', region: 'Europe occidentale', dialCode: '49', flag: '🇩🇪' },
  { iso: 'ES', name: 'Espagne', region: 'Europe du Sud', dialCode: '34', flag: '🇪🇸' },
  { iso: 'IT', name: 'Italie', region: 'Europe du Sud', dialCode: '39', flag: '🇮🇹' },
  { iso: 'PT', name: 'Portugal', region: 'Europe du Sud', dialCode: '351', flag: '🇵🇹' },
  { iso: 'AF', name: 'Afghanistan', region: 'Asie du Sud', dialCode: '93', flag: '🇦🇫' },
  { iso: 'ZA', name: 'Afrique du Sud', region: 'Afrique australe', dialCode: '27', flag: '🇿🇦' },
  { iso: 'AL', name: 'Albanie', region: 'Europe du Sud', dialCode: '355', flag: '🇦🇱' },
  { iso: 'AD', name: 'Andorre', region: 'Europe du Sud', dialCode: '376', flag: '🇦🇩' },
  { iso: 'AO', name: 'Angola', region: 'Afrique centrale', dialCode: '244', flag: '🇦🇴' },
  { iso: 'AI', name: 'Anguilla', region: 'Caraïbes', dialCode: '1264', flag: '🇦🇮' },
  { iso: 'AG', name: 'Antigua-et-Barbuda', region: 'Caraïbes', dialCode: '1268', flag: '🇦🇬' },
  { iso: 'SA', name: 'Arabie saoudite', region: 'Moyen-Orient', dialCode: '966', flag: '🇸🇦' },
  { iso: 'AR', name: 'Argentine', region: 'Amérique du Sud', dialCode: '54', flag: '🇦🇷' },
  { iso: 'AM', name: 'Arménie', region: 'Asie occidentale', dialCode: '374', flag: '🇦🇲' },
  { iso: 'AW', name: 'Aruba', region: 'Caraïbes', dialCode: '297', flag: '🇦🇼' },
  { iso: 'AU', name: 'Australie', region: 'Océanie', dialCode: '61', flag: '🇦🇺', priority: 10 },
  { iso: 'AT', name: 'Autriche', region: 'Europe occidentale', dialCode: '43', flag: '🇦🇹' },
  { iso: 'AZ', name: 'Azerbaïdjan', region: 'Asie occidentale', dialCode: '994', flag: '🇦🇿' },
  { iso: 'BS', name: 'Bahamas', region: 'Caraïbes', dialCode: '1242', flag: '🇧🇸' },
  { iso: 'BH', name: 'Bahreïn', region: 'Moyen-Orient', dialCode: '973', flag: '🇧🇭' },
  { iso: 'BD', name: 'Bangladesh', region: 'Asie du Sud', dialCode: '880', flag: '🇧🇩' },
  { iso: 'BB', name: 'Barbade', region: 'Caraïbes', dialCode: '1246', flag: '🇧🇧' },
  { iso: 'BY', name: 'Biélorussie', region: "Europe de l'Est", dialCode: '375', flag: '🇧🇾' },
  { iso: 'BZ', name: 'Belize', region: 'Amérique centrale', dialCode: '501', flag: '🇧🇿' },
  { iso: 'BJ', name: 'Bénin', region: "Afrique de l'Ouest", dialCode: '229', flag: '🇧🇯' },
  { iso: 'BM', name: 'Bermudes', region: 'Amérique du Nord', dialCode: '1441', flag: '🇧🇲' },
  { iso: 'BT', name: 'Bhoutan', region: 'Asie du Sud', dialCode: '975', flag: '🇧🇹' },
  { iso: 'BO', name: 'Bolivie', region: 'Amérique du Sud', dialCode: '591', flag: '🇧🇴' },
  { iso: 'BA', name: 'Bosnie-Herzégovine', region: 'Europe du Sud', dialCode: '387', flag: '🇧🇦' },
  { iso: 'BW', name: 'Botswana', region: 'Afrique australe', dialCode: '267', flag: '🇧🇼' },
  { iso: 'BR', name: 'Brésil', region: 'Amérique du Sud', dialCode: '55', flag: '🇧🇷' },
  { iso: 'BN', name: 'Brunei', region: 'Asie du Sud-Est', dialCode: '673', flag: '🇧🇳' },
  { iso: 'BG', name: 'Bulgarie', region: "Europe de l'Est", dialCode: '359', flag: '🇧🇬' },
  { iso: 'BF', name: 'Burkina Faso', region: "Afrique de l'Ouest", dialCode: '226', flag: '🇧🇫' },
  { iso: 'BI', name: 'Burundi', region: "Afrique de l'Est", dialCode: '257', flag: '🇧🇮' },
  { iso: 'KH', name: 'Cambodge', region: 'Asie du Sud-Est', dialCode: '855', flag: '🇰🇭' },
  { iso: 'CV', name: 'Cap-Vert', region: "Afrique de l'Ouest", dialCode: '238', flag: '🇨🇻' },
  { iso: 'CL', name: 'Chili', region: 'Amérique du Sud', dialCode: '56', flag: '🇨🇱' },
  { iso: 'CN', name: 'Chine', region: "Asie de l'Est", dialCode: '86', flag: '🇨🇳' },
  { iso: 'CY', name: 'Chypre', region: 'Europe du Sud', dialCode: '357', flag: '🇨🇾' },
  { iso: 'CO', name: 'Colombie', region: 'Amérique du Sud', dialCode: '57', flag: '🇨🇴' },
  { iso: 'KM', name: 'Comores', region: "Afrique de l'Est", dialCode: '269', flag: '🇰🇲' },
  { iso: 'KR', name: 'Corée du Sud', region: "Asie de l'Est", dialCode: '82', flag: '🇰🇷' },
  { iso: 'KP', name: 'Corée du Nord', region: "Asie de l'Est", dialCode: '850', flag: '🇰🇵' },
  { iso: 'CR', name: 'Costa Rica', region: 'Amérique centrale', dialCode: '506', flag: '🇨🇷' },
  { iso: 'HR', name: 'Croatie', region: 'Europe du Sud', dialCode: '385', flag: '🇭🇷' },
  { iso: 'CU', name: 'Cuba', region: 'Caraïbes', dialCode: '53', flag: '🇨🇺' },
  { iso: 'CW', name: 'Curaçao', region: 'Caraïbes', dialCode: '599', flag: '🇨🇼' },
  { iso: 'DK', name: 'Danemark', region: 'Europe du Nord', dialCode: '45', flag: '🇩🇰' },
  { iso: 'DJ', name: 'Djibouti', region: "Afrique de l'Est", dialCode: '253', flag: '🇩🇯' },
  { iso: 'DM', name: 'Dominique', region: 'Caraïbes', dialCode: '1767', flag: '🇩🇲' },
  { iso: 'EG', name: 'Égypte', region: 'Afrique du Nord', dialCode: '20', flag: '🇪🇬' },
  { iso: 'AE', name: 'Émirats arabes unis', region: 'Moyen-Orient', dialCode: '971', flag: '🇦🇪' },
  { iso: 'EC', name: 'Équateur', region: 'Amérique du Sud', dialCode: '593', flag: '🇪🇨' },
  { iso: 'ER', name: 'Érythrée', region: "Afrique de l'Est", dialCode: '291', flag: '🇪🇷' },
  { iso: 'EE', name: 'Estonie', region: 'Europe du Nord', dialCode: '372', flag: '🇪🇪' },
  { iso: 'SZ', name: 'Eswatini', region: 'Afrique australe', dialCode: '268', flag: '🇸🇿' },
  { iso: 'ET', name: 'Éthiopie', region: "Afrique de l'Est", dialCode: '251', flag: '🇪🇹' },
  { iso: 'FJ', name: 'Fidji', region: 'Océanie', dialCode: '679', flag: '🇫🇯' },
  { iso: 'FI', name: 'Finlande', region: 'Europe du Nord', dialCode: '358', flag: '🇫🇮' },
  { iso: 'GM', name: 'Gambie', region: "Afrique de l'Ouest", dialCode: '220', flag: '🇬🇲' },
  { iso: 'GE', name: 'Géorgie', region: 'Asie occidentale', dialCode: '995', flag: '🇬🇪' },
  { iso: 'GH', name: 'Ghana', region: "Afrique de l'Ouest", dialCode: '233', flag: '🇬🇭' },
  { iso: 'GI', name: 'Gibraltar', region: 'Europe du Sud', dialCode: '350', flag: '🇬🇮' },
  { iso: 'GR', name: 'Grèce', region: 'Europe du Sud', dialCode: '30', flag: '🇬🇷' },
  { iso: 'GD', name: 'Grenade', region: 'Caraïbes', dialCode: '1473', flag: '🇬🇩' },
  { iso: 'GL', name: 'Groenland', region: 'Amérique du Nord', dialCode: '299', flag: '🇬🇱' },
  { iso: 'GP', name: 'Guadeloupe', region: 'Caraïbes', dialCode: '590', flag: '🇬🇵' },
  { iso: 'GU', name: 'Guam', region: 'Océanie', dialCode: '1671', flag: '🇬🇺' },
  { iso: 'GT', name: 'Guatemala', region: 'Amérique centrale', dialCode: '502', flag: '🇬🇹' },
  { iso: 'GN', name: 'Guinée', region: "Afrique de l'Ouest", dialCode: '224', flag: '🇬🇳' },
  { iso: 'GW', name: 'Guinée-Bissau', region: "Afrique de l'Ouest", dialCode: '245', flag: '🇬🇼' },
  { iso: 'GQ', name: 'Guinée équatoriale', region: 'Afrique centrale', dialCode: '240', flag: '🇬🇶' },
  { iso: 'GY', name: 'Guyana', region: 'Amérique du Sud', dialCode: '592', flag: '🇬🇾' },
  { iso: 'GF', name: 'Guyane française', region: 'Amérique du Sud', dialCode: '594', flag: '🇬🇫' },
  { iso: 'HT', name: 'Haïti', region: 'Caraïbes', dialCode: '509', flag: '🇭🇹' },
  { iso: 'HN', name: 'Honduras', region: 'Amérique centrale', dialCode: '504', flag: '🇭🇳' },
  { iso: 'HK', name: 'Hong Kong', region: "Asie de l'Est", dialCode: '852', flag: '🇭🇰' },
  { iso: 'HU', name: 'Hongrie', region: "Europe de l'Est", dialCode: '36', flag: '🇭🇺' },
  { iso: 'IN', name: 'Inde', region: 'Asie du Sud', dialCode: '91', flag: '🇮🇳' },
  { iso: 'ID', name: 'Indonésie', region: 'Asie du Sud-Est', dialCode: '62', flag: '🇮🇩' },
  { iso: 'IQ', name: 'Irak', region: 'Moyen-Orient', dialCode: '964', flag: '🇮🇶' },
  { iso: 'IR', name: 'Iran', region: 'Asie du Sud', dialCode: '98', flag: '🇮🇷' },
  { iso: 'IE', name: 'Irlande', region: 'Europe du Nord', dialCode: '353', flag: '🇮🇪' },
  { iso: 'IS', name: 'Islande', region: 'Europe du Nord', dialCode: '354', flag: '🇮🇸' },
  { iso: 'IL', name: 'Israël', region: 'Moyen-Orient', dialCode: '972', flag: '🇮🇱' },
  { iso: 'JM', name: 'Jamaïque', region: 'Caraïbes', dialCode: '1876', flag: '🇯🇲' },
  { iso: 'JP', name: 'Japon', region: "Asie de l'Est", dialCode: '81', flag: '🇯🇵' },
  { iso: 'JO', name: 'Jordanie', region: 'Moyen-Orient', dialCode: '962', flag: '🇯🇴' },
  { iso: 'KZ', name: 'Kazakhstan', region: 'Asie centrale', dialCode: '7', flag: '🇰🇿', priority: 5 },
  { iso: 'KE', name: 'Kenya', region: "Afrique de l'Est", dialCode: '254', flag: '🇰🇪' },
  { iso: 'KG', name: 'Kirghizistan', region: 'Asie centrale', dialCode: '996', flag: '🇰🇬' },
  { iso: 'KI', name: 'Kiribati', region: 'Océanie', dialCode: '686', flag: '🇰🇮' },
  { iso: 'KW', name: 'Koweït', region: 'Moyen-Orient', dialCode: '965', flag: '🇰🇼' },
  { iso: 'RE', name: 'La Réunion', region: "Afrique de l'Est", dialCode: '262', flag: '🇷🇪', priority: 10 },
  { iso: 'LA', name: 'Laos', region: 'Asie du Sud-Est', dialCode: '856', flag: '🇱🇦' },
  { iso: 'LS', name: 'Lesotho', region: 'Afrique australe', dialCode: '266', flag: '🇱🇸' },
  { iso: 'LV', name: 'Lettonie', region: 'Europe du Nord', dialCode: '371', flag: '🇱🇻' },
  { iso: 'LB', name: 'Liban', region: 'Moyen-Orient', dialCode: '961', flag: '🇱🇧' },
  { iso: 'LR', name: 'Libéria', region: "Afrique de l'Ouest", dialCode: '231', flag: '🇱🇷' },
  { iso: 'LY', name: 'Libye', region: 'Afrique du Nord', dialCode: '218', flag: '🇱🇾' },
  { iso: 'LI', name: 'Liechtenstein', region: 'Europe occidentale', dialCode: '423', flag: '🇱🇮' },
  { iso: 'LT', name: 'Lituanie', region: 'Europe du Nord', dialCode: '370', flag: '🇱🇹' },
  { iso: 'LU', name: 'Luxembourg', region: 'Europe occidentale', dialCode: '352', flag: '🇱🇺' },
  { iso: 'MO', name: 'Macao', region: "Asie de l'Est", dialCode: '853', flag: '🇲🇴' },
  { iso: 'MK', name: 'Macédoine du Nord', region: 'Europe du Sud', dialCode: '389', flag: '🇲🇰' },
  { iso: 'MG', name: 'Madagascar', region: "Afrique de l'Est", dialCode: '261', flag: '🇲🇬' },
  { iso: 'MY', name: 'Malaisie', region: 'Asie du Sud-Est', dialCode: '60', flag: '🇲🇾' },
  { iso: 'MW', name: 'Malawi', region: "Afrique de l'Est", dialCode: '265', flag: '🇲🇼' },
  { iso: 'MV', name: 'Maldives', region: 'Asie du Sud', dialCode: '960', flag: '🇲🇻' },
  { iso: 'ML', name: 'Mali', region: "Afrique de l'Ouest", dialCode: '223', flag: '🇲🇱' },
  { iso: 'MT', name: 'Malte', region: 'Europe du Sud', dialCode: '356', flag: '🇲🇹' },
  { iso: 'MQ', name: 'Martinique', region: 'Caraïbes', dialCode: '596', flag: '🇲🇶' },
  { iso: 'MU', name: 'Maurice', region: "Afrique de l'Est", dialCode: '230', flag: '🇲🇺' },
  { iso: 'MR', name: 'Mauritanie', region: "Afrique de l'Ouest", dialCode: '222', flag: '🇲🇷' },
  { iso: 'YT', name: 'Mayotte', region: "Afrique de l'Est", dialCode: '262', flag: '🇾🇹' },
  { iso: 'MX', name: 'Mexique', region: 'Amérique centrale', dialCode: '52', flag: '🇲🇽' },
  { iso: 'FM', name: 'Micronésie', region: 'Océanie', dialCode: '691', flag: '🇫🇲' },
  { iso: 'MD', name: 'Moldavie', region: "Europe de l'Est", dialCode: '373', flag: '🇲🇩' },
  { iso: 'MC', name: 'Monaco', region: 'Europe occidentale', dialCode: '377', flag: '🇲🇨' },
  { iso: 'MN', name: 'Mongolie', region: "Asie de l'Est", dialCode: '976', flag: '🇲🇳' },
  { iso: 'ME', name: 'Monténégro', region: 'Europe du Sud', dialCode: '382', flag: '🇲🇪' },
  { iso: 'MZ', name: 'Mozambique', region: "Afrique de l'Est", dialCode: '258', flag: '🇲🇿' },
  { iso: 'MM', name: 'Myanmar', region: 'Asie du Sud-Est', dialCode: '95', flag: '🇲🇲' },
  { iso: 'NA', name: 'Namibie', region: 'Afrique australe', dialCode: '264', flag: '🇳🇦' },
  { iso: 'NR', name: 'Nauru', region: 'Océanie', dialCode: '674', flag: '🇳🇷' },
  { iso: 'NP', name: 'Népal', region: 'Asie du Sud', dialCode: '977', flag: '🇳🇵' },
  { iso: 'NI', name: 'Nicaragua', region: 'Amérique centrale', dialCode: '505', flag: '🇳🇮' },
  { iso: 'NE', name: 'Niger', region: "Afrique de l'Ouest", dialCode: '227', flag: '🇳🇪' },
  { iso: 'NG', name: 'Nigeria', region: "Afrique de l'Ouest", dialCode: '234', flag: '🇳🇬' },
  { iso: 'NO', name: 'Norvège', region: 'Europe du Nord', dialCode: '47', flag: '🇳🇴', priority: 10 },
  { iso: 'NC', name: 'Nouvelle-Calédonie', region: 'Océanie', dialCode: '687', flag: '🇳🇨' },
  { iso: 'NZ', name: 'Nouvelle-Zélande', region: 'Océanie', dialCode: '64', flag: '🇳🇿' },
  { iso: 'OM', name: 'Oman', region: 'Moyen-Orient', dialCode: '968', flag: '🇴🇲' },
  { iso: 'UG', name: 'Ouganda', region: "Afrique de l'Est", dialCode: '256', flag: '🇺🇬' },
  { iso: 'UZ', name: 'Ouzbékistan', region: 'Asie centrale', dialCode: '998', flag: '🇺🇿' },
  { iso: 'PK', name: 'Pakistan', region: 'Asie du Sud', dialCode: '92', flag: '🇵🇰' },
  { iso: 'PW', name: 'Palaos', region: 'Océanie', dialCode: '680', flag: '🇵🇼' },
  { iso: 'PS', name: 'Palestine', region: 'Moyen-Orient', dialCode: '970', flag: '🇵🇸' },
  { iso: 'PA', name: 'Panama', region: 'Amérique centrale', dialCode: '507', flag: '🇵🇦' },
  { iso: 'PG', name: 'Papouasie-Nouvelle-Guinée', region: 'Océanie', dialCode: '675', flag: '🇵🇬' },
  { iso: 'PY', name: 'Paraguay', region: 'Amérique du Sud', dialCode: '595', flag: '🇵🇾' },
  { iso: 'NL', name: 'Pays-Bas', region: 'Europe occidentale', dialCode: '31', flag: '🇳🇱' },
  { iso: 'PE', name: 'Pérou', region: 'Amérique du Sud', dialCode: '51', flag: '🇵🇪' },
  { iso: 'PH', name: 'Philippines', region: 'Asie du Sud-Est', dialCode: '63', flag: '🇵🇭' },
  { iso: 'PL', name: 'Pologne', region: "Europe de l'Est", dialCode: '48', flag: '🇵🇱' },
  { iso: 'PF', name: 'Polynésie française', region: 'Océanie', dialCode: '689', flag: '🇵🇫' },
  { iso: 'PR', name: 'Porto Rico', region: 'Caraïbes', dialCode: '1787', flag: '🇵🇷' },
  { iso: 'QA', name: 'Qatar', region: 'Moyen-Orient', dialCode: '974', flag: '🇶🇦' },
  { iso: 'CF', name: 'République centrafricaine', region: 'Afrique centrale', dialCode: '236', flag: '🇨🇫' },
  { iso: 'DO', name: 'République dominicaine', region: 'Caraïbes', dialCode: '1809', flag: '🇩🇴' },
  { iso: 'CZ', name: 'République tchèque', region: "Europe de l'Est", dialCode: '420', flag: '🇨🇿' },
  { iso: 'RO', name: 'Roumanie', region: "Europe de l'Est", dialCode: '40', flag: '🇷🇴' },
  { iso: 'RU', name: 'Russie', region: "Europe de l'Est", dialCode: '7', flag: '🇷🇺', priority: 10 },
  { iso: 'RW', name: 'Rwanda', region: "Afrique de l'Est", dialCode: '250', flag: '🇷🇼' },
  { iso: 'KN', name: 'Saint-Christophe-et-Niévès', region: 'Caraïbes', dialCode: '1869', flag: '🇰🇳' },
  { iso: 'SM', name: 'Saint-Marin', region: 'Europe du Sud', dialCode: '378', flag: '🇸🇲' },
  { iso: 'VC', name: 'Saint-Vincent-et-les-Grenadines', region: 'Caraïbes', dialCode: '1784', flag: '🇻🇨' },
  { iso: 'LC', name: 'Sainte-Lucie', region: 'Caraïbes', dialCode: '1758', flag: '🇱🇨' },
  { iso: 'SB', name: 'Îles Salomon', region: 'Océanie', dialCode: '677', flag: '🇸🇧' },
  { iso: 'SV', name: 'Salvador', region: 'Amérique centrale', dialCode: '503', flag: '🇸🇻' },
  { iso: 'WS', name: 'Samoa', region: 'Océanie', dialCode: '685', flag: '🇼🇸' },
  { iso: 'ST', name: 'Sao Tomé-et-Principe', region: 'Afrique centrale', dialCode: '239', flag: '🇸🇹' },
  { iso: 'RS', name: 'Serbie', region: 'Europe du Sud', dialCode: '381', flag: '🇷🇸' },
  { iso: 'SC', name: 'Seychelles', region: "Afrique de l'Est", dialCode: '248', flag: '🇸🇨' },
  { iso: 'SL', name: 'Sierra Leone', region: "Afrique de l'Ouest", dialCode: '232', flag: '🇸🇱' },
  { iso: 'SG', name: 'Singapour', region: 'Asie du Sud-Est', dialCode: '65', flag: '🇸🇬' },
  { iso: 'SK', name: 'Slovaquie', region: "Europe de l'Est", dialCode: '421', flag: '🇸🇰' },
  { iso: 'SI', name: 'Slovénie', region: 'Europe du Sud', dialCode: '386', flag: '🇸🇮' },
  { iso: 'SO', name: 'Somalie', region: "Afrique de l'Est", dialCode: '252', flag: '🇸🇴' },
  { iso: 'SD', name: 'Soudan', region: 'Afrique du Nord', dialCode: '249', flag: '🇸🇩' },
  { iso: 'SS', name: 'Soudan du Sud', region: "Afrique de l'Est", dialCode: '211', flag: '🇸🇸' },
  { iso: 'LK', name: 'Sri Lanka', region: 'Asie du Sud', dialCode: '94', flag: '🇱🇰' },
  { iso: 'SE', name: 'Suède', region: 'Europe du Nord', dialCode: '46', flag: '🇸🇪' },
  { iso: 'SR', name: 'Suriname', region: 'Amérique du Sud', dialCode: '597', flag: '🇸🇷' },
  { iso: 'SY', name: 'Syrie', region: 'Moyen-Orient', dialCode: '963', flag: '🇸🇾' },
  { iso: 'TJ', name: 'Tadjikistan', region: 'Asie centrale', dialCode: '992', flag: '🇹🇯' },
  { iso: 'TW', name: 'Taïwan', region: "Asie de l'Est", dialCode: '886', flag: '🇹🇼' },
  { iso: 'TZ', name: 'Tanzanie', region: "Afrique de l'Est", dialCode: '255', flag: '🇹🇿' },
  { iso: 'TD', name: 'Tchad', region: 'Afrique centrale', dialCode: '235', flag: '🇹🇩' },
  { iso: 'TH', name: 'Thaïlande', region: 'Asie du Sud-Est', dialCode: '66', flag: '🇹🇭' },
  { iso: 'TL', name: 'Timor oriental', region: 'Asie du Sud-Est', dialCode: '670', flag: '🇹🇱' },
  { iso: 'TG', name: 'Togo', region: "Afrique de l'Ouest", dialCode: '228', flag: '🇹🇬' },
  { iso: 'TO', name: 'Tonga', region: 'Océanie', dialCode: '676', flag: '🇹🇴' },
  { iso: 'TT', name: 'Trinité-et-Tobago', region: 'Caraïbes', dialCode: '1868', flag: '🇹🇹' },
  { iso: 'TM', name: 'Turkménistan', region: 'Asie centrale', dialCode: '993', flag: '🇹🇲' },
  { iso: 'TR', name: 'Turquie', region: 'Asie occidentale', dialCode: '90', flag: '🇹🇷' },
  { iso: 'TV', name: 'Tuvalu', region: 'Océanie', dialCode: '688', flag: '🇹🇻' },
  { iso: 'UA', name: 'Ukraine', region: "Europe de l'Est", dialCode: '380', flag: '🇺🇦' },
  { iso: 'UY', name: 'Uruguay', region: 'Amérique du Sud', dialCode: '598', flag: '🇺🇾' },
  { iso: 'VU', name: 'Vanuatu', region: 'Océanie', dialCode: '678', flag: '🇻🇺' },
  { iso: 'VA', name: 'Vatican', region: 'Europe du Sud', dialCode: '379', flag: '🇻🇦' },
  { iso: 'VE', name: 'Venezuela', region: 'Amérique du Sud', dialCode: '58', flag: '🇻🇪' },
  { iso: 'VN', name: 'Viêt Nam', region: 'Asie du Sud-Est', dialCode: '84', flag: '🇻🇳' },
  { iso: 'YE', name: 'Yémen', region: 'Moyen-Orient', dialCode: '967', flag: '🇾🇪' },
  { iso: 'ZM', name: 'Zambie', region: "Afrique de l'Est", dialCode: '260', flag: '🇿🇲' },
  { iso: 'ZW', name: 'Zimbabwe', region: "Afrique de l'Est", dialCode: '263', flag: '🇿🇼' },
];

export function getCountryByIso(iso: string): CountryDialInfo {
  return WORLD_COUNTRIES.find((c) => c.iso === iso) || WORLD_COUNTRIES[0];
}

/**
 * Recognizes country & geographic region from an international prefix (+... or 00...).
 * Longest matching dialCode wins; if multiple countries share the dialCode, keeps preferredIso if matching.
 */
export function detectCountryByPhonePrefix(
  rawInput: string,
  preferredIso?: string
): { country: CountryDialInfo | null; nationalNumber: string } {
  const cleaned = rawInput.trim().replace(/[\s\-().]/g, '');
  let intlDigits = '';
  if (cleaned.startsWith('+')) {
    intlDigits = cleaned.slice(1).replace(/\D/g, '');
  } else if (cleaned.startsWith('00')) {
    intlDigits = cleaned.slice(2).replace(/\D/g, '');
  } else {
    return { country: null, nationalNumber: cleaned.replace(/\D/g, '') };
  }

  if (!intlDigits) {
    return { country: null, nationalNumber: '' };
  }

  // Sort dial codes descending by length so +1242 matches before +1, +243 matches before +2, etc.
  const matchingCountries = WORLD_COUNTRIES.filter((c) =>
    intlDigits.startsWith(c.dialCode)
  ).sort((a, b) => {
    if (b.dialCode.length !== a.dialCode.length) {
      return b.dialCode.length - a.dialCode.length;
    }
    if (preferredIso) {
      if (a.iso === preferredIso) return -1;
      if (b.iso === preferredIso) return 1;
    }
    return (b.priority ?? 0) - (a.priority ?? 0);
  });

  if (matchingCountries.length === 0) {
    return { country: null, nationalNumber: intlDigits };
  }

  const best = matchingCountries[0];
  return {
    country: best,
    nationalNumber: intlDigits.slice(best.dialCode.length),
  };
}

// Countries where national leading '0' MUST be preserved in E.164 format
const KEEP_LEADING_ZERO_ISOS = new Set(['CI', 'IT', 'SM', 'VA']);

export interface PhoneValidationResult {
  e164: string;
  isValid: boolean;
  internationalFormatted: string;
  detectedCountryIso?: string;
}

export function looksLikeEmail(raw: string): boolean {
  const s = raw.trim();
  return s.includes('@') && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
}

function isAcceptedParsedPhone(
  parsed: ReturnType<typeof parsePhoneNumberFromString>
): boolean {
  if (!parsed) return false;
  if (parsed.isValid()) return true;
  return (
    parsed.isPossible() &&
    typeof parsed.nationalNumber === 'string' &&
    parsed.nationalNumber.length >= 6 &&
    /^\+[1-9]\d{6,14}$/.test(parsed.number)
  );
}

export function validateAndFormatPhone(
  country: CountryDialInfo,
  rawLocal: string
): PhoneValidationResult {
  const trimmed = rawLocal.trim();
  if (!trimmed || trimmed.includes('@')) {
    return {
      e164: `+${country.dialCode}`,
      isValid: false,
      internationalFormatted: `+${country.dialCode}`,
    };
  }

  const cleaned = trimmed.replace(/[\s\-().]/g, '');
  if (!cleaned) {
    return {
      e164: `+${country.dialCode}`,
      isValid: false,
      internationalFormatted: `+${country.dialCode}`,
    };
  }

  // Convert "00..." international exit code into "+..."
  const normalizedInput = cleaned.startsWith('00')
    ? `+${cleaned.slice(2).replace(/\D/g, '')}`
    : cleaned.startsWith('+')
    ? `+${cleaned.slice(1).replace(/\D/g, '')}`
    : cleaned.replace(/\D/g, '');

  if (normalizedInput.startsWith('+')) {
    const parsed = parsePhoneNumberFromString(normalizedInput);
    if (parsed) {
      return {
        e164: parsed.number,
        isValid: isAcceptedParsedPhone(parsed),
        internationalFormatted: parsed.formatInternational(),
        detectedCountryIso: parsed.country,
      };
    }
    return {
      e164: normalizedInput,
      isValid: false,
      internationalFormatted: normalizedInput,
    };
  }

  const iso = country.iso as CountryCode;
  // First try parsing in the selected country context (respects national trunk rules like +225 07... vs +243 08...)
  const parsedLocal = parsePhoneNumberFromString(normalizedInput, iso);
  if (isAcceptedParsedPhone(parsedLocal)) {
    return {
      e164: parsedLocal!.number,
      isValid: true,
      internationalFormatted: parsedLocal!.formatInternational(),
      detectedCountryIso: parsedLocal!.country || country.iso,
    };
  }

  // Edge case: user pasted dial code without '+' (e.g. "243812345678" with CD selected)
  if (
    normalizedInput.startsWith(country.dialCode) &&
    normalizedInput.length > country.dialCode.length + 5
  ) {
    const parsedWithPlus = parsePhoneNumberFromString(`+${normalizedInput}`);
    if (isAcceptedParsedPhone(parsedWithPlus)) {
      return {
        e164: parsedWithPlus!.number,
        isValid: true,
        internationalFormatted: parsedWithPlus!.formatInternational(),
        detectedCountryIso: parsedWithPlus!.country || country.iso,
      };
    }
  }

  // Partial typing fallback while still typing digits
  let digits = normalizedInput;
  if (digits.startsWith('0') && digits.length > 6 && !KEEP_LEADING_ZERO_ISOS.has(country.iso)) {
    digits = digits.slice(1);
  }
  const fallbackE164 = `+${country.dialCode}${digits}`;
  const fallbackParsed = parsePhoneNumberFromString(fallbackE164);

  return {
    e164: fallbackParsed?.number || fallbackE164,
    isValid: isAcceptedParsedPhone(fallbackParsed),
    internationalFormatted: fallbackParsed?.formatInternational() || fallbackE164,
    detectedCountryIso: fallbackParsed?.country || country.iso,
  };
}

export function buildE164PhoneNumber(country: CountryDialInfo, rawLocal: string): string {
  return validateAndFormatPhone(country, rawLocal).e164;
}
