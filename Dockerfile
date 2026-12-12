FROM apify/actor-node:22 AS build
COPY package*.json ./
RUN npm ci --include=dev
COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM apify/actor-node:22
COPY --from=build /usr/src/app/node_modules ./node_modules
COPY --from=build /usr/src/app/dist ./dist
COPY package*.json ./
CMD ["node", "--max-old-space-size=128", "dist/main.js"]
