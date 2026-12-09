import React, { useEffect, useState } from 'react';
import {
  COUNTRY_HIERARCHY,
  formatPlaceHierarchy,
  parsePlaceHierarchy,
} from '@shared/places';

export function PlaceSelect({
  id,
  label,
  value,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  existingTreePlaces?: string[];
  disabled?: boolean;
  onChange: (next: string) => void;
}) {
  const [country, setCountry] = useState('');
  const [customCountry, setCustomCountry] = useState('');
  const [admin1, setAdmin1] = useState('');
  const [customAdmin1, setCustomAdmin1] = useState('');
  const [admin2, setAdmin2] = useState('');
  const [locality, setLocality] = useState('');

  // Sync incoming value once when prop changes externally
  useEffect(() => {
    const parsed = parsePlaceHierarchy(value);
    if (parsed.country === '__other__') {
      setCountry('__other__');
      setCustomCountry('');
      setAdmin1('');
      setCustomAdmin1('');
      setAdmin2('');
      setLocality(parsed.locality);
    } else {
      setCountry(parsed.country);
      setCustomCountry('');
      setAdmin1(parsed.admin1);
      setCustomAdmin1('');
      setAdmin2(parsed.admin2);
      setLocality(parsed.locality);
    }
  }, [value]);

  const geo = COUNTRY_HIERARCHY.find((c) => c.name === country);
  const admin1Options = geo ? Object.keys(geo.divisions).sort((a, b) => a.localeCompare(b)) : [];
  const admin2Options = geo && admin1 && geo.divisions[admin1] ? geo.divisions[admin1] : [];

  const emit = (next: {
    country: string;
    customCountry: string;
    admin1: string;
    customAdmin1: string;
    admin2: string;
    locality: string;
  }) => {
    const effectiveCountry = next.country === '__other__' ? next.customCountry : next.country;
    const effectiveAdmin1 = next.admin1 === '__other__' ? next.customAdmin1 : next.admin1;
    const effectiveAdmin2 = next.admin2 === '__other__' ? '' : next.admin2;
    const formatted = formatPlaceHierarchy({
      country: effectiveCountry,
      admin1: effectiveAdmin1,
      admin2: effectiveAdmin2,
      locality: next.locality,
    });
    onChange(formatted);
  };

  return (
    <fieldset
      className="field-group"
      style={{
        border: '1px solid var(--border)',
        borderRadius: 8,
        padding: '10px 12px',
        margin: '0 0 12px 0',
        background: 'var(--surface)',
      }}
    >
      <legend style={{ fontWeight: 600, fontSize: '0.88rem', padding: '0 4px' }}>{label}</legend>

      {/* Level 1: Country */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8 }}>
        <div>
          <label htmlFor={`${id}-country`} className="help-text" style={{ display: 'block', marginBottom: 2 }}>
            Country
          </label>
          <select
            id={`${id}-country`}
            className="select"
            disabled={disabled}
            value={country}
            onChange={(e) => {
              const nextCountry = e.target.value;
              setCountry(nextCountry);
              setAdmin1('');
              setCustomAdmin1('');
              setAdmin2('');
              emit({
                country: nextCountry,
                customCountry,
                admin1: '',
                customAdmin1: '',
                admin2: '',
                locality,
              });
            }}
          >
            <option value="">— Select country —</option>
            {COUNTRY_HIERARCHY.map((c) => (
              <option key={c.name} value={c.name}>
                {c.name}
              </option>
            ))}
            <option value="__other__">Other country…</option>
          </select>
        </div>

        {/* Level 2: Country-specific Province / State / County / Region */}
        {geo && (
          <div>
            <label htmlFor={`${id}-admin1`} className="help-text" style={{ display: 'block', marginBottom: 2 }}>
              {geo.admin1Label}
            </label>
            <select
              id={`${id}-admin1`}
              className="select"
              disabled={disabled}
              value={admin1}
              onChange={(e) => {
                const nextAdmin1 = e.target.value;
                setAdmin1(nextAdmin1);
                setAdmin2('');
                emit({
                  country,
                  customCountry,
                  admin1: nextAdmin1,
                  customAdmin1,
                  admin2: '',
                  locality,
                });
              }}
            >
              <option value="">— Select {geo.admin1Label.toLowerCase()} —</option>
              {admin1Options.map((div) => (
                <option key={div} value={div}>
                  {div}
                </option>
              ))}
              <option value="__other__">Other {geo.admin1Label.toLowerCase()}…</option>
            </select>
          </div>
        )}

        {/* Level 3: District / Municipality / City */}
        {geo && admin1 && admin1 !== '__other__' && (
          <div>
            <label htmlFor={`${id}-admin2`} className="help-text" style={{ display: 'block', marginBottom: 2 }}>
              {geo.admin2Label}
            </label>
            <select
              id={`${id}-admin2`}
              className="select"
              disabled={disabled}
              value={admin2}
              onChange={(e) => {
                const nextAdmin2 = e.target.value;
                setAdmin2(nextAdmin2);
                emit({
                  country,
                  customCountry,
                  admin1,
                  customAdmin1,
                  admin2: nextAdmin2,
                  locality,
                });
              }}
            >
              <option value="">— Select {geo.admin2Label.toLowerCase()} —</option>
              {admin2Options.map((city) => (
                <option key={city} value={city}>
                  {city}
                </option>
              ))}
              <option value="__other__">Other town / village…</option>
            </select>
          </div>
        )}
      </div>

      {/* Optional custom country / province / village details */}
      {country === '__other__' && (
        <input
          className="input"
          style={{ marginTop: 8 }}
          disabled={disabled}
          value={customCountry}
          onChange={(e) => {
            setCustomCountry(e.target.value);
            emit({ country, customCountry: e.target.value, admin1, customAdmin1, admin2, locality });
          }}
          placeholder="Enter country name"
        />
      )}

      {admin1 === '__other__' && (
        <input
          className="input"
          style={{ marginTop: 8 }}
          disabled={disabled}
          value={customAdmin1}
          onChange={(e) => {
            setCustomAdmin1(e.target.value);
            emit({ country, customCountry, admin1, customAdmin1: e.target.value, admin2, locality });
          }}
          placeholder={`Enter ${geo?.admin1Label.toLowerCase() || 'province / state'}`}
        />
      )}

      {(country !== '' || locality !== '') && (
        <div style={{ marginTop: 8 }}>
          <label htmlFor={`${id}-locality`} className="help-text" style={{ display: 'block', marginBottom: 2 }}>
            Village / Town / Specific Place (optional)
          </label>
          <input
            id={`${id}-locality`}
            className="input"
            disabled={disabled}
            value={locality}
            onChange={(e) => {
              setLocality(e.target.value);
              emit({ country, customCountry, admin1, customAdmin1, admin2, locality: e.target.value });
            }}
            placeholder="e.g. Village, chiefdom, neighborhood, or hospital"
          />
        </div>
      )}
    </fieldset>
  );
}
