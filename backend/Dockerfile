FROM node:20-alpine

WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm install

COPY src ./src
COPY scripts ./scripts
COPY sql ./sql

EXPOSE 4000
CMD ["node", "src/index.js"]
