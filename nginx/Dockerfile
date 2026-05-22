FROM nginx:1.27-alpine

# Drop the stock default site so our config is the only one served.
RUN rm /etc/nginx/conf.d/default.conf

COPY nginx.conf /etc/nginx/nginx.conf

# Cert volume is mounted from host: /etc/nginx/certs/{fullchain.pem,privkey.pem}
EXPOSE 80 443

HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD wget -q --spider http://localhost/ || exit 1

CMD ["nginx", "-g", "daemon off;"]
