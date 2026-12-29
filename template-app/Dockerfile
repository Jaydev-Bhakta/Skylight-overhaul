FROM node:22-alpine
WORKDIR /app
COPY server.js ./
COPY public ./public
COPY locales ./locales
RUN chmod -R a+rX /app
USER node
EXPOSE 3000
CMD ["node", "server.js"]
