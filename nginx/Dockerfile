FROM nginx:1.27-alpine

# Drop the stock default site so our config is the only one served.
RUN rm /etc/nginx/conf.d/default.conf

COPY nginx.conf /etc/nginx/nginx.conf

# Cert volume is mounted from host: /etc/nginx/certs/{fullchain.pem,privkey.pem}
EXPOSE 80 443

# Healthcheck hits port 80 /nginx-health which always returns 200
# (even when TLS certs are being loaded on 443).
HEALTHCHECK --interval=10s --timeout=5s --retries=3 --start-period=5s \
  CMD wget -q --spider http://localhost/nginx-health || exit 1

CMD ["nginx", "-g", "daemon off;"]
