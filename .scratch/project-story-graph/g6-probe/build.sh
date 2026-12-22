set -e
"$FRONT"/node_modules/.bin/tsc --noEmit --target es2022 --module esnext --moduleResolution bundler --jsx react-jsx --skipLibCheck --strict main.tsx graph.ts
"$FRONT"/node_modules/.bin/vite build
