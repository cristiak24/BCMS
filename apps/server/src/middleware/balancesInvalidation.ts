import type { NextFunction, Request, Response } from 'express';
import { invalidateClubBalances } from '../services/clubFinance';

const READS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Balances are shared between requests for a moment (services/clubFinance.ts
 * clubBalances). Any request that may write — a payment, the Stripe webhook,
 * a fee setting, a player, a team, an event — drops them when it starts and
 * again when it ends, so nothing computed before its commit is handed out
 * after it.
 */
export function invalidateBalancesOnWrite(req: Request, res: Response, next: NextFunction) {
    if (READS.has(req.method)) return next();
    invalidateClubBalances();
    let done = false;
    const end = () => {
        if (done) return;
        done = true;
        invalidateClubBalances();
    };
    res.on('finish', end);
    res.on('close', end);
    next();
}
