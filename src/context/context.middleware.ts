import { Injectable, NestMiddleware } from '@nestjs/common';
import { NextFunction, Request, Response } from 'express';
import { getAuditConfig, getHierarchyLevels } from '../config/nestjs-futkaey.accessor';

@Injectable()
export class ContextMiddleware implements NestMiddleware {
  use(req: Request, _res: Response, next: NextFunction): void {
    let cls: { set: (k: string, v: string) => void; isActive?: () => boolean; run?: (cb: () => void) => void } | null;
    try {
      const { ClsServiceManager } = require('nestjs-cls');
      cls = ClsServiceManager.getClsService();
    } catch {
      return next();
    }

    if (!cls) {
      return next();
    }

    const populate = (clsService: { set: (k: string, v: string) => void }): void => {
      // Extract hierarchy level headers
      const levels = getHierarchyLevels();
      for (const level of levels) {
        const headerValue = req.headers[level.headerName.toLowerCase()] as string | undefined;
        const clsKey = level.clsKey ?? level.headerName;
        if (headerValue) {
          clsService.set(clsKey, headerValue);
        }
      }

      // Extract audit headers
      const auditConfig = getAuditConfig();

      const userIdHeader = auditConfig.userIdHeader ?? 'x-user-id';
      const userId = req.headers[userIdHeader.toLowerCase()] as string | undefined;
      if (userId) {
        clsService.set(auditConfig.userIdClsKey ?? userIdHeader, userId);
      }

      const correlationIdHeader = auditConfig.correlationIdHeader ?? 'x-correlation-id';
      const correlationId = req.headers[correlationIdHeader.toLowerCase()] as string | undefined;
      if (correlationId) {
        clsService.set(correlationIdHeader, correlationId);
      }
    };

    // This middleware can run before nestjs-cls' own middleware has opened a context (module middleware order
    // follows module registration). Open one here so the values it sets are never lost.
    if (cls.isActive && cls.run && !cls.isActive()) {
      const active = cls;
      cls.run(() => {
        populate(active);
        next();
      });
      return;
    }

    populate(cls);
    next();
  }
}
