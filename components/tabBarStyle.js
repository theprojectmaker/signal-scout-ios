// The bottom tab bar's normal look, in one place: the layout uses it, and a screen that hides the bar (the Games tab in
// full screen) puts exactly this back, because React Navigation replaces the whole style when a screen sets its own.
export const tabBarBase = (dark) => ({
  backgroundColor: dark ? '#1C1C1E' : '#FFFFFF',
  borderTopColor: dark ? '#38383A' : '#E5E5EA',
});
