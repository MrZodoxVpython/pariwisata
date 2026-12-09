export const SITE = {
  name: 'Canyoning Bali',
  // Seeded placeholder only. The real origin is configured per deploy via
  // SITE_URL (server) and VITE_SITE_URL / Vercel's own env (client build).
  url: '',
  phone: '+62 813 3957 8001',
  email: 'info@canyoningbali.id',
  currency: 'IDR',
};

export const PICKUP = [
  { id: 'ubud', label: 'Ubud — free pickup', fee: 0 },
  { id: 'sanur', label: 'Sanur — +IDR 100,000 / group', fee: 100000 },
  { id: 'canggu', label: 'Canggu / Seminyak / Kuta — +IDR 150,000 / group', fee: 150000 },
  { id: 'nusadua', label: 'Nusa Dua / Jimbaran — +IDR 200,000 / group', fee: 200000 },
  { id: 'own', label: 'I will make my own way to the basecamp', fee: 0 },
];

export const formatIDR = (n) =>
  new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', minimumFractionDigits: 0 }).format(n);

export const getTour = (id, tours) => tours.find((t) => t.id === id) || null;
export const getPickup = (id) => PICKUP.find((p) => p.id === id) || PICKUP[0];