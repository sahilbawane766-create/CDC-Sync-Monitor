FROM node:24-slim

WORKDIR /app

COPY package.json ./
RUN npm install

COPY . .
RUN npm run build

ENV NODE_ENV=production \
    SQLITE_SOURCE_PATH=/var/data/cdc_source.db \
    SQLITE_REPLICA_PATH=/var/data/cdc_replica.db

EXPOSE 10000

CMD ["npm", "start"]
