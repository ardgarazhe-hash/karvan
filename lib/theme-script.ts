/** Runs before the first picture, so the page never flashes in the wrong colours. The same rule as in lib/theme.ts. */
export const themeScript = `(function(){var t='auto';try{t=localStorage.getItem('karvan-theme')||'auto'}catch(e){}var h=new Date().getHours();if(t==='day'||(t!=='night'&&h>=7&&h<19))document.documentElement.classList.add('day')})()`;
