import express from 'express';
import cors from 'cors';
import financeRoutes, { stripeWebhookHandler } from './routes/finance';
import userRoutes from './routes/users';
import authRoutes from './routes/auth';
import profileRoutes from './routes/profile';
import manageAccessRoutes from './routes/manageAccess';
import clubAdminRoutes from './routes/clubAdmin';
import invitationsRoutes from './routes/invitations';
import clubsRoutes from './routes/clubs';
import superAdminRoutes from './routes/superAdmin';
import basketballRoutes from './routes/basketball';
import dashboardRoutes from './routes/dashboard';
import teamsRoutes from './routes/teams';
import playerRoutes from './routes/playerRoutes';
import eventRoutes from './routes/eventRoutes';
import l12Routes from './routes/l12';
import clubDocumentRoutes from './routes/clubDocuments';
import contactRoutes from './routes/contacts';
import familyRequestRoutes from './routes/familyRequests';
import familyRoutes from './routes/family';
import fileRoutes from './routes/files';
import gameRoutes from './routes/games';
import notificationRoutes from './routes/notificationRoutes';
import privacyRoutes from './routes/privacy';
import pushRoutes from './routes/push';
import announcementRoutes from './routes/announcements';
import logisticsRoutes from './routes/logistics';
import evaluationRoutes from './routes/evaluations';
import { loadServerEnv } from './lib/loadEnv';
import { cspReportRoute } from './routes/cspReport';
import { clientErrorRoute } from './routes/clientErrors';
import { createAllowedOrigins, isOriginAllowed } from './lib/corsOrigins';
import { securityHeaders } from './middleware/securityHeaders';
import { isoTimestampReplacer } from './lib/dateUtils';
import { invalidateBalancesOnWrite } from './middleware/balancesInvalidation';

loadServerEnv();

export function createServerApp() {
    const app = express();
    // No "X-Powered-By: Express" fingerprint; security headers on every answer.
    app.disable('x-powered-by');
    app.use(securityHeaders);
    const allowedOrigins = createAllowedOrigins(process.env);

    app.use(cors({
        origin(origin, callback) {
            // No Origin header: same-origin, server-to-server, curl, Stripe
            // webhooks. CORS is a browser mechanism; nothing to enforce.
            if (!origin || isOriginAllowed(origin, allowedOrigins, process.env)) {
                callback(null, true);
                return;
            }

            // Answer WITHOUT CORS headers (the browser then blocks the read)
            // instead of throwing — an Error here fell through to the global
            // handler and turned every rejected preflight into a logged 500.
            console.warn(`[CORS] rejected origin: ${origin}`);
            callback(null, false);
        },
        methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
        // Identity is proven by the Clerk session token in `Authorization` only.
        // The old `X-User-*` headers are no longer read by the server and are
        // deliberately not allowed through CORS either.
        // X-BCMS-Child: a parent's selected child (lib/selfPlayer.ts) — a selection
        // checked against their own links, never an identity claim.
        allowedHeaders: ['Content-Type', 'Authorization', 'Accept', 'X-BCMS-Child'],
        exposedHeaders: ['Content-Length', 'Content-Type'],
        // Every API call carries Authorization, so each one needs a preflight;
        // without a max-age browsers re-send it after ~5s, doubling the round
        // trips of nearly every request. (Chrome caps this at 2h.)
        maxAge: 2 * 60 * 60,
    }));
    // Before every route, the Stripe webhook included (services/clubFinance.ts).
    app.use(invalidateBalancesOnWrite);
    app.post('/api/finance/stripe/webhook', express.raw({ type: 'application/json' }), stripeWebhookHandler);
    // Before express.json(): CSP reports come as application/csp-report.
    app.post('/api/csp-report', ...cspReportRoute);
    // Own small body limit and text/plain (sendBeacon), so also before express.json().
    app.post('/api/client-errors', ...clientErrorRoute);
    app.use(express.json());
    // Raw `timestamp` text left unmapped by a route leaves as ISO with `Z`.
    app.set('json replacer', isoTimestampReplacer);

    app.use((req, res, next) => {
        if (process.env.NODE_ENV !== 'production') {
            console.log(`[Request] ${req.method} ${req.path}`);
        }
        next();
    });

    app.use('/api/finance', financeRoutes);
    app.use('/api/users', userRoutes);
    app.use('/api/auth', authRoutes);
    app.use('/api/profile', profileRoutes);
    app.use('/api/manage-access', manageAccessRoutes);
    app.use('/api/club-admin', clubAdminRoutes);
    app.use('/api/invitations', invitationsRoutes);
    app.use('/api/clubs', clubsRoutes);
    app.use('/api/super-admin', superAdminRoutes);
    app.use('/api/basketball', basketballRoutes);
    app.use('/api/dashboard', dashboardRoutes);
    app.use('/api/teams', teamsRoutes);
    app.use('/api/players', playerRoutes);
    app.use('/api/events', eventRoutes);
    app.use('/api/l12', l12Routes);
    app.use('/api/club-documents', clubDocumentRoutes);
    app.use('/api/contacts', contactRoutes);
    app.use('/api/family-requests', familyRequestRoutes);
    app.use('/api/family', familyRoutes);
    app.use('/api/files', fileRoutes);
    app.use('/api/games', gameRoutes);
    app.use('/api/notifications', notificationRoutes);
    app.use('/api/privacy', privacyRoutes);
    app.use('/api/push', pushRoutes);
    app.use('/api/announcements', announcementRoutes);
    app.use('/api/logistics', logisticsRoutes);
    app.use('/api/evaluations', evaluationRoutes);

    app.get('/', (_req, res) => {
        res.send('BCMS API is running');
    });

    app.use('/api', (_req, res) => {
        res.status(404).json({ success: false, error: 'API route not found.' });
    });

    app.use((error: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
        console.error('[Unhandled API error]', error);
        res.status(500).json({ success: false, error: 'Internal server error.' });
    });

    return app;
}

export const app = createServerApp();
