import {createContext, useContext} from 'react';

/** Display mode (light / dark / system), set in Settings (Spec 01 AC1.2, Spec 05). */
export type ColorMode = 'light' | 'dark' | 'system';
export const ColorModeContext = createContext<{mode: ColorMode; setMode: (m: ColorMode) => void}>({mode: 'system', setMode: () => {}});
export const useColorMode = () => useContext(ColorModeContext);
