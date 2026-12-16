/**
 * Ambient declarations for what Vite resolves but TypeScript does not know about.
 *
 * Stylesheets are imported for their side effect: Vite emits a hashed CSS file and lists
 * it in the asset manifest, which is how the generator learns the real file name. The
 * import has no types because there is nothing to import at runtime.
 */
declare module '*.css';
