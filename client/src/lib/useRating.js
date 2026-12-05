import { useApp } from '../context/AppContext';
import { computeRating } from './rating';

/** Single source of truth for the rating shown across the site. */
export function useRating() {
  const { content } = useApp();
  return computeRating(content.google, content.reviews, content.tripadvisor);
}

export { computeRating, formatRating } from './rating';
