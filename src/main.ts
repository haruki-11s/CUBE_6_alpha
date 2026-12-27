import './style.css';
import { initApp } from './ui/app';

// The fonts come from another site and may be late: until they are here, the device's own fonts are shown.
const fonts = document.getElementById('fonts') as HTMLLinkElement | null;
if (fonts?.sheet) fonts.media = 'all';
else fonts?.addEventListener('load', () => { fonts.media = 'all'; });

initApp(document.getElementById('app') as HTMLElement);
