export const ACTIVE_BADGE_COLOR = '#1D4ED8';

export function formatBadgeText(label: string): string {
  const cleaned = label.trim().replace(/\s+/g, ' ');
  if (!cleaned) {
    return '';
  }

  const words = cleaned.split(' ').filter((word) => word.length > 0);
  if (words.length >= 2) {
    return words
      .slice(0, 3)
      .map((word) => word[0] ?? '')
      .join('')
      .toUpperCase();
  }

  const single = words[0] ?? '';
  return single.slice(0, 3).toUpperCase();
}
