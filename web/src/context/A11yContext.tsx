import React, { createContext, useContext, useEffect, useState } from 'react';

interface A11yState {
  highContrast: boolean;
  largeText: boolean;
  reducedMotion: boolean;
  lowBandwidthMode: boolean;
  setHighContrast: (v: boolean) => void;
  setLargeText: (v: boolean) => void;
  setReducedMotion: (v: boolean) => void;
  setLowBandwidthMode: (v: boolean) => void;
}

const A11yContext = createContext<A11yState | null>(null);

export function A11yProvider({ children }: { children: React.ReactNode }) {
  const [highContrast, setHighContrast] = useState(() => localStorage.getItem('kw_contrast') === 'high');
  const [largeText, setLargeText] = useState(() => localStorage.getItem('kw_text_scale') === 'large');
  const [reducedMotion, setReducedMotion] = useState(() => localStorage.getItem('kw_reduced_motion') === 'true');
  const [lowBandwidthMode, setLowBandwidthMode] = useState(() => localStorage.getItem('kw_low_bw') === 'true');

  useEffect(() => {
    document.documentElement.dataset.contrast = highContrast ? 'high' : 'normal';
    localStorage.setItem('kw_contrast', highContrast ? 'high' : 'normal');
  }, [highContrast]);

  useEffect(() => {
    document.documentElement.dataset.textScale = largeText ? 'large' : 'normal';
    localStorage.setItem('kw_text_scale', largeText ? 'large' : 'normal');
  }, [largeText]);

  useEffect(() => {
    document.documentElement.dataset.reducedMotion = reducedMotion ? 'true' : 'false';
    localStorage.setItem('kw_reduced_motion', reducedMotion ? 'true' : 'false');
  }, [reducedMotion]);

  useEffect(() => {
    localStorage.setItem('kw_low_bw', lowBandwidthMode ? 'true' : 'false');
  }, [lowBandwidthMode]);

  return (
    <A11yContext.Provider
      value={{
        highContrast,
        largeText,
        reducedMotion,
        lowBandwidthMode,
        setHighContrast,
        setLargeText,
        setReducedMotion,
        setLowBandwidthMode,
      }}
    >
      {children}
    </A11yContext.Provider>
  );
}

export function useA11y() {
  const ctx = useContext(A11yContext);
  if (!ctx) throw new Error('useA11y must be used inside A11yProvider');
  return ctx;
}
