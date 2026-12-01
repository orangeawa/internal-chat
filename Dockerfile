FROM docker.1ms.run/library/node:20-alpine AS build

WORKDIR /app

# 前端构建需要 esbuild（devDependency），所以这一层不省略 dev 依赖
COPY package.json package-lock.json ./
RUN npm ci

COPY build.js ./
COPY src ./src
COPY www ./www
RUN npm run build

FROM docker.1ms.run/library/node:20-alpine

ENV NODE_ENV=production
WORKDIR /app

COPY package.json package-lock.json ./
# 只有 ws 一个运行时依赖
RUN npm ci --omit=dev && npm cache clean --force

COPY index.js ./
COPY src ./src
# 只带走构建产物和静态资源，不带前端源码
COPY --from=build /app/www/index.html ./www/index.html
COPY --from=build /app/www/dist ./www/dist
COPY www/favicon.ico ./www/favicon.ico

EXPOSE 8081

# 健康检查：静态首页能正常返回即视为存活
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8081/').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "index.js", "8081"]
