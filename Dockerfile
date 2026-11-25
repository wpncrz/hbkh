FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY . .
ENV HOST=0.0.0.0 PORT=3777
EXPOSE 3777
VOLUME /app/data
CMD ["node", "server/index.js"]
