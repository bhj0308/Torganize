# Builds the web client, then runs the API server which also serves it.
FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
# Only production deps in the runtime image (vite/react stay in the build stage).
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY server ./server
COPY --from=build /app/client/dist ./client/dist
ENV SERVE_WEB_DIR=./client/dist
EXPOSE 8787
# Hosts inject PORT; the server prefers it over API_PORT.
CMD ["node", "server/index.js"]
