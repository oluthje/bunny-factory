# Known repos

Facts about specific repos that are easy to miss. Paths are relative to `~/development/`.

## app (Bunny web app)

- **Tokens:** `app/src/styles/tokens.ts` is the source. `app/src/styles/tokens.css` is a generated `:root` block of CSS variables, so paste it whole as the template's `TOKENS` block. Report chrome uses only `--r-*` variables, so nothing clashes.
- **Text roles:** the app styles text by role classes (`text-display`, `text-title-lg`, `text-title`, `text-body`, `text-body-strong`, `text-label`, `text-field-label`, `text-caption`), which a Tailwind plugin builds from `tokens.ts`. Rebuild each class you use from its `--text-<role>-size|line-height|weight|tracking|color` variables.
- **Font:** `--font-family-body` names `Markpro`, and the CSS doesn't declare it, so declare it yourself:

  ```css
  @font-face { font-family: Markpro; font-weight: 400; src: url(file:///Users/oscarluthje/development/app/public/fonts/MarkPro.woff); }
  @font-face { font-family: Markpro; font-weight: 500; src: url(file:///Users/oscarluthje/development/app/public/fonts/MarkPro-Medium.woff); }
  @font-face { font-family: Markpro; font-weight: 700; src: url(file:///Users/oscarluthje/development/app/public/fonts/MarkPro-Bold.woff); }
  ```

- **Realistic data:** `*.stories.tsx` files sit next to their components and carry realistic props. Take mock data from them first.

## components (`@bunnyapp/components`)

The embeddable portal components, built with antd 5 and Tailwind using the `bunny-` prefix, styled from Less (`src/styles/input.less`, `global-vars.less`). The app's tokens don't come from here. Mock from this repo only when the question is about the embedded portal.
