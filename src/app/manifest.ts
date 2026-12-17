import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'AgriPOS Unified — Panay • Bodega • Ponte',
    short_name: 'AgriPOS',
    description:
      'Unified multi-branch Point of Sale & Inventory system for Panay Feeds Store, Bodega Warehouse, and Ponte Fresh Vegetables.',
    start_url: '/',
    display: 'standalone',
    orientation: 'any',
    background_color: '#F7F8FA',
    theme_color: '#FFFFFF',
    icons: [
      {
        src: '/icon.svg',
        sizes: 'any',
        type: 'image/svg+xml',
        purpose: 'maskable',
      },
      {
        src: '/icon.svg',
        sizes: '512x512',
        type: 'image/svg+xml',
        purpose: 'any',
      },
    ],
  };
}
