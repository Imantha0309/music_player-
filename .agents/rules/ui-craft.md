# UI craft rules

- Use semantic HTML5: landmarks, buttons for actions, labels for inputs, and accessible names for icon-only controls.
- Lay everything out on an 8px grid; spacing, radii and sizes should resolve to multiples of 8 wherever practical.
- Keep accessibility non-negotiable: keyboard operation, visible 3px focus rings, sufficient contrast, reduced-motion support, and `aria-hidden`/`pointer-events:none` for decoration.
- Define colours, spacing, radii and motion durations as CSS variables on `:root` (with theme overrides where needed).
- Soft warm gradients and soft shadows are allowed. Keep them gentle enough that text remains readable; do not use heavy drop shadows or 3D effects.
- Decorative artwork is `aria-hidden`. User-supplied asset placeholders must use the exact requested filenames and sizes so replacing a file needs no code change.
- No dead controls: every visible control must perform a real action or open a real view.
- Prefer transform-only animation and pause continuous motion when the tab is hidden or reduced motion is requested.
