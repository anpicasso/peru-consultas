FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY server.js rest.js byparr.js mcp_server.js ./
COPY providers ./providers
ENV BYPARR_URL=http://byparr-plus-byparr-1:8191
EXPOSE 8333
CMD ["node", "server.js", "serve"]
