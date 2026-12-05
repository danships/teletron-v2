export const scene = {
  target: 'web',
  theme: 'dark',
  grid: { rows: 1, columns: 1, gap: 'small', padding: 'small' },
  modules: [
    {
      id: 'clock',
      mode: 'local',
      placement: { row: 1, column: 1, rowSpan: 1, columnSpan: 1 },
      component: {
        type: 'text',
        value: { type: 'clock', format: 'HH:mm' },
        size: 'small',
        weight: 'regular',
        tone: 'default',
      },
    },
  ],
};
