import type { DestinationScene } from './types';

export const PRESET_SCENES: DestinationScene[] = [
  {
    id: 'manhattan-jfk',
    title: 'New York · JFK & Manhattan',
    regionLabel: 'USA · KJFK Corridor & Skyline',
    prompt:
      'Live satellite sortie over New York Harbor, Lower Manhattan skyscrapers, and JFK approach traffic.',
    biome: 'metropolis',
    previewImageUrl: '/src/assets/images/preset_manhattan_dawn_1796558609486.jpg',
    defaultCenter: { lat: 40.708, lng: -74.015 },
    palette: {
      skyTop: '#1e293b',
      horizon: '#f59e0b',
      groundTint: '#1e293b',
      accentLight: '#fb923c',
    },
  },
  {
    id: 'tokyo-haneda',
    title: 'Tokyo Bay · RJTT',
    regionLabel: 'Japan · Minato & Haneda Approach',
    prompt:
      'Low-altitude tactical patrol over Tokyo Bay, Haneda runways, and dense urban towers.',
    biome: 'metropolis',
    previewImageUrl: '/src/assets/images/preset_tokyo_dusk_1796558608852.jpg',
    defaultCenter: { lat: 35.6415, lng: 139.763 },
    palette: {
      skyTop: '#0b1830',
      horizon: '#1e3a5f',
      groundTint: '#0d1522',
      accentLight: '#f59e0b',
    },
  },
  {
    id: 'swiss-alps',
    title: 'Bernese Alps',
    regionLabel: 'Switzerland · Glacial Peaks',
    prompt:
      'High-speed canyon & ridge flight over snow-capped Bernese Alps peaks and Meiringen valley.',
    biome: 'alpine',
    previewImageUrl: '/src/assets/images/preset_alps_ridge_1796558608748.jpg',
    defaultCenter: { lat: 46.5475, lng: 7.9851 },
    palette: {
      skyTop: '#1d4ed8',
      horizon: '#93c5fd',
      groundTint: '#334155',
      accentLight: '#fbbf24',
    },
  },
];

export const QUICK_CITIES: Array<{
  name: string;
  region: string;
  lat: number;
  lng: number;
  biome: DestinationScene['biome'];
}> = [
  { name: 'KJFK Airport', region: 'New York Arrivals', lat: 40.6413, lng: -73.7781, biome: 'coastal' },
  { name: 'London Heathrow', region: 'EGLL Approach', lat: 51.47, lng: -0.4543, biome: 'metropolis' },
  { name: 'San Francisco', region: 'Golden Gate · KSFO', lat: 37.8199, lng: -122.4783, biome: 'coastal' },
  { name: 'Dubai', region: 'Burj Khalifa · OMDB', lat: 25.1972, lng: 55.2744, biome: 'metropolis' },
];

export const TITLE_HERO_IMAGE = '/src/assets/images/title_jet_horizon_1796558608252.jpg';
