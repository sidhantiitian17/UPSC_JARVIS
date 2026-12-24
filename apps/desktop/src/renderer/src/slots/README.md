# Screen slots

Add a panel to a screen by adding one file here. Do not edit the screen or `routes.tsx`.

`<screen>.<top|bottom>.<order>.<name>.tsx`, for example `mains.bottom.20.answer-habit.tsx`

- `screen` is an id from `SCREENS` in `@jarvis/shared`; `order` is a number, lowest first; `name` is kebab-case.
- The file default-exports a component without props. It loads lazily inside its own error boundary.
- Tests go beside it as `<same name>.test.tsx`. In a test that renders `AppRoutes`, use `findBy…`.
