/**
 * Punto de entrada del renderer. La misma página sirve a la ventana principal y a las ventanas
 * auxiliares (`?view=…`); cada una carga solo su código para que las auxiliares abran al instante.
 */
const view = new URLSearchParams(window.location.search).get('view');

if (view === 'backup-job') void import('./backup-job-main');
else void import('./app-main');
