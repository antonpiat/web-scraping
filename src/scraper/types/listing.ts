export type PosterType = 'individual' | 'group';

export type Listing = {
  source: string;
  title: string;
  url: string;
  datePosted: string; // ISO string
  location: string;
  description: string;
  price: string;
  contactName: string;
  phone: string;
  email: string;
  category: string;
  posterType: PosterType;
};

