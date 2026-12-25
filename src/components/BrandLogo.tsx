import React from 'react';

interface BrandLogoProps {
  className?: string;
  size?: number;
}

export function BrandLogo({ className = '', size = 40 }: BrandLogoProps) {
  return (
    <img
      src="/janyojna-logo.jpeg"
      width={size}
      height={size}
      className={className}
      style={{ objectFit: 'contain', flexShrink: 0 }}
      alt=""
      aria-hidden="true"
    />
  );
}
