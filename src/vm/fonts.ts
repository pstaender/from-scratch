/** The fonts of the block "show text": common ones that devices bring along, each with what to use where it is missing. */
const FAMILIES: Record<string, string> = {
  Arial: 'Arial, Helvetica, sans-serif',
  Verdana: 'Verdana, Geneva, sans-serif',
  'Trebuchet MS': '"Trebuchet MS", Tahoma, sans-serif',
  'Times New Roman': '"Times New Roman", Times, serif',
  Georgia: 'Georgia, "Times New Roman", serif',
  'Courier New': '"Courier New", Courier, monospace',
  'Comic Sans MS': '"Comic Sans MS", "Comic Sans", "Chalkboard SE", cursive',
  Impact: 'Impact, Haettenschweiler, "Arial Narrow Bold", sans-serif',
};

export const cssFont = (font: string, style: string, size: number): string =>
  `${style === 'italic' ? 'italic ' : ''}${style === 'bold' ? 'bold ' : ''}${size}px ${FAMILIES[font] ?? 'sans-serif'}`;
