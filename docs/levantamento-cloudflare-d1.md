# Levantamento: demonstração do IstmoMed em Cloudflare Worker + D1

Escopo: versão de demonstração independente (repositório reserva), só com dados fictícios
(John Doe / Jane Doe, IDs 000 / 111). Nada aqui conecta ao Convex original da Blooma, lê dados de
produção ou usa credenciais existentes.

## Recomendação antes de tudo

O caminho atual (site no Cloudflare + backend próprio no Convex Cloud `steady-ram-142`, separado do
da Blooma) já está pronto: falta **um** `convex deploy` com a correção `865701e`. Trocar o Convex por
D1 significa reescrever o backend inteiro e a camada de dados do front-end (estimativa abaixo:
dias de trabalho, com risco de bugs novos perto do pitch). **Sugestão: publicar o `865701e` e usar o
Convex da reserva para o pitch.** Este documento fica como plano caso a equipe decida migrar depois.

## 1. O que o visitante usa

### Login e sessão

| Peça                      | Hoje (Convex)                                                                                                                                                          |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Entrar sem login          | `auth:signIn` com o provedor `visitante` (`convex/lib/visitorProvider.ts`)                                                                                             |
| Preparar conta e hospital | `visitor:ensureVisitor` (`convex/visitor.ts`): cria a conta `visitante@istmomed.example.com`, o Hospital Blooma (setores e leitos de exemplo) e a liga como **member** |
| Sessão                    | JWT do `@convex-dev/auth` (`JWT_PRIVATE_KEY`, `JWKS`) guardado no navegador                                                                                            |
| Quem sou eu               | `users.current`, `platform.isCurrentUserPlatformAdmin`, `onboarding.getMyOnboardingStatus`                                                                             |
| Qual hospital             | `tenants.listOrganizations`                                                                                                                                            |
| Permissões                | `tenants.checkPermission` (esconde Configurações para member)                                                                                                          |

### Enfermagem e Farmácia (`convex/medications.ts`)

| Função                | Tipo                       | Quem usa                                              |
| --------------------- | -------------------------- | ----------------------------------------------------- |
| `listSectorsWithBeds` | consulta                   | os dois perfis (filtros e formulário)                 |
| `listRequests`        | consulta **em tempo real** | os dois perfis (fila, acompanhar entregas, histórico) |
| `createPrescription`  | escrita                    | Enfermagem (com trava de urgência e de controlados)   |
| `cancelRequest`       | escrita                    | Enfermagem (só antes do aceite)                       |
| `confirmReceived`     | escrita                    | Enfermagem                                            |
| `reportDeliveryError` | escrita                    | Enfermagem (volta ao topo da fila)                    |
| `acknowledgeRefusal`  | escrita                    | Enfermagem ("Ciente")                                 |
| `acceptRequest`       | escrita                    | Farmácia (trava "em andamento" por aparelho)          |
| `markSent`            | escrita                    | Farmácia (refrigerado)                                |
| `refuse`              | escrita                    | Farmácia (justificativa)                              |

Regra de acesso em todas: `requireHospitalAccess` (membro ativo do hospital). Setores e leitos
(`hospitalStructure.*`) exigem `settings:manage`, que o visitante **não** tem.

### Tempo real

Toda a sincronização "sem F5" vem de `useQuery(api.medications.listRequests)`: o Convex reenvia a
lista sempre que uma escrita muda um pedido. Não há outro canal de tempo real no fluxo do visitante.

## 2. Menor implementação em Worker + D1

1. **Worker (API HTTP)** em `worker/`: um endpoint por função da tabela acima
   (`POST /api/prescriptions`, `POST /api/requests/:id/accept`, …) e `GET /api/requests`.
2. **D1** com 4 tabelas: `sectors`, `beds`, `medication_requests` (mesmos campos do
   `convex/schema.ts`, `deliveryErrors` como JSON) e `visitor_sessions`.
3. **Sessão de visitante sem senha**: `POST /api/visitor` cria um token aleatório, grava em
   `visitor_sessions` e devolve em cookie `HttpOnly`. Perfil fixo de membro: não existem rotas de
   setores e leitos, então não há como administrar.
4. **Tempo real simplificado**: _polling_ de `GET /api/requests?since=<updatedAt>` a cada 2–3 s.
   É o menor passo. A alternativa fiel ("instantâneo") é um Durable Object com WebSocket por
   hospital, que avisa os navegadores a cada escrita — mais código e mais configuração.
5. **Dados de exemplo**: um `seed.sql` com o Hospital Blooma (UTI Adulto 6 leitos, Pronto-Socorro 5,
   Enfermaria Clínica 8, Pediatria 4) e pedidos John Doe / Jane Doe.

## 3. Reaproveitar × refazer

**Reaproveita sem mudar**

- `convex/lib/medicationOptions.ts` (status, urgências, motivos) e
  `convex/lib/controlledSubstances.ts` (Portaria 344): são TypeScript puro.
- As regras de validação de `medications.ts` (`cleanItem`, ordem da fila, travas): copiar a lógica
  para o Worker trocando `ctx.db` por SQL.
- Toda a interface visual de `client/src/components/medications/*` (≈2.800 linhas).

**Refaz**

- `convex/medications.ts` (619 linhas) → rotas do Worker + SQL.
- Login: `@convex-dev/auth`, `visitorProvider`, `visitor.ts` → sessão de visitante própria.
- Camada de dados do front-end: trocar `useQuery`/`useMutation` do `convex/react` por chamadas
  `fetch` + polling em `nursing.tsx`, `pharmacy.tsx`, `shared.tsx`, `history.tsx`, `workspace.tsx`.
- `dashboard.tsx`, `routes/_authenticated.tsx`, `main.tsx`: tirar `ConvexAuthProvider`,
  `users.current`, `tenants.*`, `onboarding.*`, `platform.*` (substituir por "visitante, member,
  Hospital Blooma" fixos).
- Remover da build da demo as telas que dependem só do Convex (dev-\*, platform-admin,
  sectors-settings).

**Estimativa**: 2 a 4 dias de trabalho com testes manuais completos dos dois perfis.

## 4. O que falta no GitHub para isso

- `worker/` (código da API) e `worker/schema.sql`, `worker/seed.sql`.
- `wrangler.jsonc`: hoje só publica arquivos estáticos (`assets`). Precisa de `main` (o Worker),
  `d1_databases` (binding `DB`, com o `database_id` criado no painel) e, se usar WebSocket,
  `durable_objects`.
- Variável de build do front-end para apontar para a API do próprio Worker (no lugar de
  `VITE_CONVEX_URL`).
- No Cloudflare: criar o banco D1 (`wrangler d1 create istmomed-demo`) e aplicar
  `schema.sql`/`seed.sql`. Nenhuma credencial existente é necessária.
