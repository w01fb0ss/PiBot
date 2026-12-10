/** Todo colour swatches and sticker emoji shared by the todo list and the todo sheet. */
export interface TodoStickerItem {
  key: string;
  emoji: string;
}

export const TODO_COLORS: Array<string> = [
  'coral',
  'apricot',
  'lemon',
  'mint',
  'sky',
  'lavender',
  'blossom',
  'stone',
];

export const TODO_STICKERS: Array<TodoStickerItem> = [
  { key: 'phone', emoji: '📞' },
  { key: 'cake', emoji: '🎂' },
  { key: 'plane', emoji: '✈️' },
  { key: 'pill', emoji: '💊' },
  { key: 'work', emoji: '💼' },
  { key: 'home', emoji: '🏠' },
  { key: 'money', emoji: '💰' },
  { key: 'book', emoji: '📚' },
  { key: 'run', emoji: '🏃' },
  { key: 'heart', emoji: '❤️' },
  { key: 'star', emoji: '⭐' },
  { key: 'meeting', emoji: '🗓️' },
];

export function resolveTodoColorHex(color?: string): string {
  switch (color) {
    case 'coral':
      return '#F06A6A';
    case 'apricot':
      return '#F59E56';
    case 'lemon':
      return '#E8C547';
    case 'mint':
      return '#4DC496';
    case 'sky':
      return '#4CA3FA';
    case 'lavender':
      return '#9B7BF7';
    case 'blossom':
      return '#F07BB5';
    case 'stone':
      return '#9CA3AF';
    default:
      return '#F59E56';
  }
}

export function resolveTodoStickerEmoji(sticker?: string): string {
  if (!sticker) return '';
  for (let i = 0; i < TODO_STICKERS.length; i++) {
    if (TODO_STICKERS[i].key === sticker) return TODO_STICKERS[i].emoji;
  }
  return '';
}
