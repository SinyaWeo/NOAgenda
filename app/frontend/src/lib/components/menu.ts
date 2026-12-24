import { createContext } from 'svelte';

/** Lets a `MenuItem` close the menu it is in before it acts. */
export const [getMenu, setMenu] = createContext<{ close: () => void }>();
