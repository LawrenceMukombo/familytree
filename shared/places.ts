export const GENDER_OPTIONS = [
  'Female',
  'Male',
  'Non-binary',
  'Prefer not to say',
] as const;

export interface CountryGeo {
  name: string;
  admin1Label: string; // Province, State, County, Region, District
  admin2Label: string; // District, City / Town, Municipality, Sub-county
  divisions: Record<string, string[]>;
}

export const COUNTRY_HIERARCHY: readonly CountryGeo[] = [
  {
    name: 'Angola',
    admin1Label: 'Province',
    admin2Label: 'Municipality / City',
    divisions: {
      Bengo: ['Caxito', 'Ambriz', 'Dande'],
      Benguela: ['Benguela', 'Lobito', 'Catumbela', 'Ganda'],
      Bié: ['Kuito', 'Andulo', 'Camacupa'],
      Cabinda: ['Cabinda', 'Cacongo', 'Buco-Zau'],
      'Cuando Cubango': ['Menongue', 'Cuito Cuanavale', 'Mavinga'],
      'Cuanza Norte': ['Ndalatando', 'Cambambe', 'Cazengo'],
      'Cuanza Sul': ['Sumbe', 'Porto Amboim', 'Waku Kungo'],
      Cunene: ['Ondjiva', 'Cahama', 'Xangongo'],
      Huambo: ['Huambo', 'Caála', 'Bailundo', 'Londuimbali'],
      Huíla: ['Lubango', 'Chibia', 'Matala', 'Quipungo'],
      Luanda: ['Luanda', 'Belas', 'Cacuaco', 'Cazenga', 'Viana', 'Talatona'],
      'Lunda Norte': ['Dundo', 'Lucapa', 'Chitato', 'Cambulo'],
      'Lunda Sul': ['Saurimo', 'Cacolo', 'Dala', 'Muconda'],
      Malanje: ['Malanje', 'Cacuso', 'Calandula'],
      Moxico: ['Luena', 'Cazombo', 'Lumbala Nguimbo', 'Léua', 'Camanongue', 'Alto Zambeze'],
      Namibe: ['Moçâmedes', 'Tômbua', 'Bibala'],
      Uíge: ['Uíge', 'Negage', 'Maquela do Zombo'],
      Zaire: ['Mbanza Kongo', 'Soyo', 'Nzeto'],
    },
  },
  {
    name: 'Zambia',
    admin1Label: 'Province',
    admin2Label: 'District / Town',
    divisions: {
      Central: ['Kabwe', 'Kapiri Mposhi', 'Mkushi', 'Mumbwa', 'Serenje', 'Chibombo'],
      Copperbelt: ['Ndola', 'Kitwe', 'Chingola', 'Mufulira', 'Luanshya', 'Chililabombwe', 'Kalulushi'],
      Eastern: ['Chipata', 'Katete', 'Petauke', 'Lundazi', 'Mambwe', 'Nyimba'],
      Luapula: ['Mansa', 'Samfya', 'Kawambwa', 'Nchelenge', 'Mwense'],
      Lusaka: ['Lusaka', 'Chilanga', 'Chongwe', 'Kafue', 'Luangwa', 'Rufunsa'],
      Muchinga: ['Chinsali', 'Mpika', 'Isoka', 'Nakonde', 'Chama'],
      Northern: ['Kasama', 'Mbala', 'Mpulungu', 'Luwingu', 'Mporokoso'],
      'North-Western': ['Solwezi', 'Mwinilunga', 'Zambezi', 'Kabompo', 'Kasempa', 'Mufumbwe', 'Chavuma', 'Manyinga', 'Kalumbila', 'Ikelenge'],
      Southern: ['Livingstone', 'Choma', 'Mazabuka', 'Monze', 'Kalomo', 'Siavonga', 'Namwala'],
      Western: ['Mongu', 'Kaoma', 'Senanga', 'Sesheke', 'Kalabo', 'Lukulu', 'Shangombo'],
    },
  },
  {
    name: 'Democratic Republic of the Congo',
    admin1Label: 'Province',
    admin2Label: 'City / Territory',
    divisions: {
      'Haut-Katanga': ['Lubumbashi', 'Likasi', 'Kipushi', 'Kasumbalesa', 'Kambove'],
      Kinshasa: ['Kinshasa', 'Gombe', 'Limete', 'Ngaliema', 'Matete'],
      'Kongo Central': ['Matadi', 'Boma', 'Mbanza-Ngungu', 'Muanda'],
      Kasaï: ['Tshikapa', 'Luebo', 'Ilebo'],
      'Kasaï-Central': ['Kananga', 'Demba', 'Dibaya'],
      'Kasaï-Oriental': ['Mbuji-Mayi', 'Kabeya-Kamwanga', 'Miabi'],
      Lualaba: ['Kolwezi', 'Dilolo', 'Kapanga', 'Kasaji', 'Mutshatsha', 'Sandoa'],
      'Nord-Kivu': ['Goma', 'Beni', 'Butembo', 'Rutshuru'],
      'Sud-Kivu': ['Bukavu', 'Uvira', 'Baraka', 'Kalehe'],
      Tanganyika: ['Kalemie', 'Kongolo', 'Manono', 'Moba'],
      Tshopo: ['Kisangani', 'Isangi', 'Ubundu'],
    },
  },
  {
    name: 'South Africa',
    admin1Label: 'Province',
    admin2Label: 'City / Municipality',
    divisions: {
      'Eastern Cape': ['Gqeberha (Port Elizabeth)', 'East London', 'Mthatha', 'Makhanda'],
      'Free State': ['Bloemfontein', 'Welkom', 'Bethlehem', 'Sasolburg'],
      Gauteng: ['Johannesburg', 'Pretoria', 'Soweto', 'Sandton', 'Benoni', 'Centurion'],
      'KwaZulu-Natal': ['Durban', 'Pietermaritzburg', 'Richards Bay', 'Newcastle'],
      Limpopo: ['Polokwane', 'Thohoyandou', 'Tzaneen', 'Mokopane'],
      Mpumalanga: ['Mbombela (Nelspruit)', 'eMalahleni (Witbank)', 'Secunda'],
      'North West': ['Mahikeng', 'Rustenburg', 'Klerksdorp', 'Potchefstroom'],
      'Northern Cape': ['Kimberley', 'Upington', 'Springbok'],
      'Western Cape': ['Cape Town', 'Stellenbosch', 'Paarl', 'George'],
    },
  },
  {
    name: 'Zimbabwe',
    admin1Label: 'Province',
    admin2Label: 'City / District',
    divisions: {
      Bulawayo: ['Bulawayo'],
      Harare: ['Harare', 'Chitungwiza', 'Epworth'],
      Manicaland: ['Mutare', 'Chipinge', 'Rusape', 'Nyanga'],
      'Mashonaland Central': ['Bindura', 'Shamva', 'Mt Darwin'],
      'Mashonaland East': ['Marondera', 'Ruwa', 'Mutoko'],
      'Mashonaland West': ['Chinhoyi', 'Kadoma', 'Kariba', 'Norton'],
      Masvingo: ['Masvingo', 'Chiredzi', 'Gutu'],
      'Matabeleland North': ['Victoria Falls', 'Hwange', 'Lupane'],
      'Matabeleland South': ['Gwanda', 'Beitbridge', 'Plumtree'],
      Midlands: ['Gweru', 'Kwekwe', 'Zvishavane', 'Shurugwi'],
    },
  },
  {
    name: 'Namibia',
    admin1Label: 'Region',
    admin2Label: 'Town / Constituency',
    divisions: {
      Erongo: ['Swakopmund', 'Walvis Bay', 'Omaruru'],
      'Kavango East': ['Rundu', 'Divundu'],
      'Kavango West': ['Nkurenkuru'],
      Khomas: ['Windhoek'],
      Ohangwena: ['Eenhana', 'Helao Nafidi'],
      Oshana: ['Oshakati', 'Ongwediva', 'Ondangwa'],
      Otjozondjupa: ['Otjiwarongo', 'Grootfontein', 'Okahandja'],
      Zambezi: ['Katima Mulilo', 'Bukalo'],
    },
  },
  {
    name: 'Botswana',
    admin1Label: 'District',
    admin2Label: 'City / Town',
    divisions: {
      Central: ['Serowe', 'Palapye', 'Mahalapye', 'Selebi-Phikwe'],
      Chobe: ['Kasane'],
      Kweneng: ['Molepolole', 'Mogoditshane'],
      'North-East': ['Francistown'],
      'North-West': ['Maun', 'Gumare'],
      'South-East': ['Gaborone', 'Tlokweng', 'Ramotswa'],
      Southern: ['Kanye', 'Lobatse', 'Jwaneng'],
    },
  },
  {
    name: 'Malawi',
    admin1Label: 'Region',
    admin2Label: 'District / City',
    divisions: {
      Central: ['Lilongwe', 'Kasungu', 'Salima', 'Dedza', 'Ntcheu'],
      Northern: ['Mzuzu', 'Karonga', 'Mzimba', 'Nkhata Bay'],
      Southern: ['Blantyre', 'Zomba', 'Mangochi', 'Mulanje', 'Nsanje'],
    },
  },
  {
    name: 'Mozambique',
    admin1Label: 'Province',
    admin2Label: 'City / District',
    divisions: {
      'Cabo Delgado': ['Pemba', 'Montepuez'],
      Gaza: ['Xai-Xai', 'Chókwè'],
      Inhambane: ['Inhambane', 'Maxixe'],
      Manica: ['Chimoio'],
      Maputo: ['Maputo', 'Matola'],
      Nampula: ['Nampula', 'Nacala'],
      Sofala: ['Beira', 'Dondo'],
      Tete: ['Tete', 'Moatize'],
      Zambézia: ['Quelimane', 'Mocuba'],
    },
  },
  {
    name: 'Kenya',
    admin1Label: 'County',
    admin2Label: 'Town / Sub-county',
    divisions: {
      Kiambu: ['Thika', 'Kiambu', 'Ruiru', 'Kikuyu'],
      Kilifi: ['Kilifi', 'Malindi', 'Watamu'],
      Kisumu: ['Kisumu', 'Ahero', 'Maseno'],
      Machakos: ['Machakos', 'Athi River', 'Kangundo'],
      Mombasa: ['Mombasa', 'Nyali', 'Likoni'],
      Nairobi: ['Nairobi', 'Westlands', 'Kasarani', 'Langata'],
      Nakuru: ['Nakuru', 'Naivasha', 'Gilgil'],
      'Uasin Gishu': ['Eldoret', 'Turbo'],
    },
  },
  {
    name: 'Nigeria',
    admin1Label: 'State',
    admin2Label: 'City / LGA',
    divisions: {
      'Abuja (FCT)': ['Abuja', 'Gwagwalada', 'Kuje'],
      Anambra: ['Awka', 'Onitsha', 'Nnewi'],
      Delta: ['Asaba', 'Warri', 'Sapele'],
      Enugu: ['Enugu', 'Nsukka', 'Awgu'],
      Kaduna: ['Kaduna', 'Zaria', 'Kafanchan'],
      Kano: ['Kano', 'Wudil'],
      Lagos: ['Lagos', 'Ikeja', 'Lekki', 'Badagry', 'Ikorodu'],
      Ogun: ['Abeokuta', 'Ijebu-Ode', 'Ota'],
      Oyo: ['Ibadan', 'Ogbomosho', 'Oyo'],
      Rivers: ['Port Harcourt', 'Bonny', 'Obio-Akpor'],
    },
  },
  {
    name: 'Ghana',
    admin1Label: 'Region',
    admin2Label: 'City / District',
    divisions: {
      Ashanti: ['Kumasi', 'Obuasi', 'Ejisu'],
      Central: ['Cape Coast', 'Winneba', 'Elmina'],
      Eastern: ['Koforidua', 'Nkawkaw', 'Nsawam'],
      'Greater Accra': ['Accra', 'Tema', 'Madina', 'Teshie'],
      Northern: ['Tamale', 'Yendi'],
      Volta: ['Ho', 'Hohoe', 'Keta'],
      Western: ['Sekondi-Takoradi', 'Tarkwa'],
    },
  },
  {
    name: 'Tanzania',
    admin1Label: 'Region',
    admin2Label: 'City / District',
    divisions: {
      Arusha: ['Arusha', 'Karatu', 'Monduli'],
      'Dar es Salaam': ['Dar es Salaam', 'Kinondoni', 'Ilala', 'Temeke'],
      Dodoma: ['Dodoma', 'Kondoa'],
      Mbeya: ['Mbeya', 'Tukuyu'],
      Mwanza: ['Mwanza', 'Ilemela'],
      Zanzibar: ['Zanzibar City', 'Chake-Chake'],
    },
  },
  {
    name: 'Uganda',
    admin1Label: 'Region',
    admin2Label: 'District / City',
    divisions: {
      Central: ['Kampala', 'Entebbe', 'Wakiso', 'Masaka', 'Mukono'],
      Eastern: ['Jinja', 'Mbale', 'Soroti', 'Tororo'],
      Northern: ['Gulu', 'Lira', 'Arua'],
      Western: ['Mbarara', 'Fort Portal', 'Kabale', 'Hoima'],
    },
  },
  {
    name: 'Portugal',
    admin1Label: 'District',
    admin2Label: 'City / Municipality',
    divisions: {
      Braga: ['Braga', 'Guimarães', 'Barcelos'],
      Coimbra: ['Coimbra', 'Figueira da Foz'],
      Faro: ['Faro', 'Portimão', 'Lagos'],
      Lisboa: ['Lisbon', 'Sintra', 'Cascais', 'Amadora', 'Oeiras'],
      Porto: ['Porto', 'Vila Nova de Gaia', 'Matosinhos'],
      Setúbal: ['Setúbal', 'Almada', 'Barreiro'],
    },
  },
  {
    name: 'United Kingdom',
    admin1Label: 'Country / Nation',
    admin2Label: 'City / County',
    divisions: {
      England: ['London', 'Birmingham', 'Manchester', 'Leeds', 'Liverpool', 'Bristol', 'Oxford', 'Cambridge'],
      'Northern Ireland': ['Belfast', 'Derry', 'Lisburn'],
      Scotland: ['Edinburgh', 'Glasgow', 'Aberdeen', 'Dundee'],
      Wales: ['Cardiff', 'Swansea', 'Newport'],
    },
  },
  {
    name: 'United States',
    admin1Label: 'State',
    admin2Label: 'City / County',
    divisions: {
      California: ['Los Angeles', 'San Francisco', 'San Diego', 'Sacramento', 'San Jose'],
      Florida: ['Miami', 'Orlando', 'Tampa', 'Jacksonville'],
      Georgia: ['Atlanta', 'Savannah', 'Augusta'],
      Illinois: ['Chicago', 'Springfield', 'Naperville'],
      Maryland: ['Baltimore', 'Silver Spring', 'Bethesda'],
      'New York': ['New York City', 'Buffalo', 'Albany', 'Rochester'],
      Texas: ['Houston', 'Dallas', 'Austin', 'San Antonio'],
      Virginia: ['Richmond', 'Alexandria', 'Virginia Beach'],
      Washington: ['Seattle', 'Tacoma', 'Spokane'],
    },
  },
  {
    name: 'Canada',
    admin1Label: 'Province / Territory',
    admin2Label: 'City',
    divisions: {
      Alberta: ['Calgary', 'Edmonton', 'Red Deer'],
      'British Columbia': ['Vancouver', 'Victoria', 'Surrey'],
      Manitoba: ['Winnipeg', 'Brandon'],
      Ontario: ['Toronto', 'Ottawa', 'Mississauga', 'Hamilton'],
      Quebec: ['Montreal', 'Quebec City', 'Gatineau'],
    },
  },
  {
    name: 'Brazil',
    admin1Label: 'State',
    admin2Label: 'City',
    divisions: {
      Bahia: ['Salvador', 'Feira de Santana'],
      'Distrito Federal': ['Brasília'],
      'Minas Gerais': ['Belo Horizonte', 'Uberlândia'],
      'Rio de Janeiro': ['Rio de Janeiro', 'Niterói'],
      'São Paulo': ['São Paulo', 'Campinas', 'Santos'],
    },
  },
];

export function formatPlaceHierarchy(parts: {
  country: string;
  admin1?: string;
  admin2?: string;
  locality?: string;
}): string {
  return [parts.locality, parts.admin2, parts.admin1, parts.country]
    .map((s) => (s || '').trim())
    .filter(Boolean)
    .join(', ');
}

export function parsePlaceHierarchy(placeText: string): {
  country: string;
  admin1: string;
  admin2: string;
  locality: string;
} {
  const raw = (placeText || '').trim();
  if (!raw) return { country: '', admin1: '', admin2: '', locality: '' };

  const segments = raw.split(/\s*,\s*|\s+—\s+/).map((s) => s.trim()).filter(Boolean);
  // Check if last segment matches a known country
  const last = segments[segments.length - 1];
  const matchedCountry = COUNTRY_HIERARCHY.find((c) => c.name.toLowerCase() === last.toLowerCase());

  if (matchedCountry) {
    const rest = segments.slice(0, -1);
    let admin1 = '';
    let admin2 = '';
    let locality = '';

    if (rest.length >= 1) {
      const candidate1 = rest[rest.length - 1];
      const divKey = Object.keys(matchedCountry.divisions).find(
        (d) => d.toLowerCase() === candidate1.toLowerCase()
      );
      if (divKey) {
        admin1 = divKey;
        if (rest.length >= 2) {
          const candidate2 = rest[rest.length - 2];
          const cities = matchedCountry.divisions[divKey] || [];
          const cityMatch = cities.find((c) => c.toLowerCase() === candidate2.toLowerCase());
          if (cityMatch) {
            admin2 = cityMatch;
            locality = rest.slice(0, -2).join(', ');
          } else {
            locality = rest.slice(0, -1).join(', ');
          }
        }
      } else {
        locality = rest.join(', ');
      }
    }
    return { country: matchedCountry.name, admin1, admin2, locality };
  }

  // Fallback: check if first segment matches a country (e.g. "Angola — Luanda")
  const firstMatch = COUNTRY_HIERARCHY.find((c) => c.name.toLowerCase() === segments[0].toLowerCase());
  if (firstMatch) {
    const second = segments[1] || '';
    const divKey = Object.keys(firstMatch.divisions).find((d) => d.toLowerCase() === second.toLowerCase());
    return {
      country: firstMatch.name,
      admin1: divKey || '',
      admin2: '',
      locality: divKey ? segments.slice(2).join(', ') : second,
    };
  }

  return { country: '__other__', admin1: '', admin2: '', locality: raw };
}

export function composeDisplayName(parts: {
  givenName?: string;
  middleName?: string;
  otherNames?: string;
  familyName?: string;
  fallbackDisplayName?: string;
}): string {
  const joined = [parts.givenName, parts.middleName, parts.otherNames, parts.familyName]
    .map((s) => (s || '').trim())
    .filter(Boolean)
    .join(' ');
  return joined || (parts.fallbackDisplayName || '').trim();
}
