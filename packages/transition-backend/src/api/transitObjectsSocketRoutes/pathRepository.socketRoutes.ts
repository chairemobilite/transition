/*
 * Copyright Polytechnique Montreal and contributors
 *
 * This file is licensed under the MIT License.
 * License text available at https://opensource.org/licenses/MIT
 */
import type { EventEmitter } from 'events';

import * as Status from 'chaire-lib-common/lib/utils/Status';
import TrError from 'chaire-lib-common/lib/utils/TrError';
import type { IPathRepository, PathQueryFilter } from 'transition-common/lib/services/path/IPathRepository';
import type Path from 'transition-common/lib/services/path/Path';
import BackendPathRepository from '../../services/transitObjects/transitPaths/BackendPathRepository';

type PathFilterRequest = {
    filter?: PathQueryFilter;
};

type GetPathRequest = {
    id: string;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

const parseOptionalIdList = (value: Record<string, unknown>, key: string): { valid: boolean; ids?: string[] } => {
    const ids = value[key];
    if (ids === undefined) {
        return { valid: true };
    }
    if (!Array.isArray(ids) || !ids.every((id): id is string => typeof id === 'string')) {
        return { valid: false };
    }
    return { valid: true, ids };
};

const parsePathQueryFilter = (value: unknown): PathQueryFilter | undefined => {
    if (value === undefined || value === null) {
        return {};
    }
    if (!isRecord(value)) {
        return undefined;
    }

    const allowedKeys = new Set(['lineIds', 'agencyIds', 'pathIds']);
    if (Object.keys(value).some((key) => !allowedKeys.has(key))) {
        return undefined;
    }

    const lineIds = parseOptionalIdList(value, 'lineIds');
    const agencyIds = parseOptionalIdList(value, 'agencyIds');
    const pathIds = parseOptionalIdList(value, 'pathIds');
    if (!lineIds.valid || !agencyIds.valid || !pathIds.valid) {
        return undefined;
    }

    return {
        lineIds: lineIds.ids,
        agencyIds: agencyIds.ids,
        pathIds: pathIds.ids
    };
};

// Parse the `getPath` request. It expects to have a single key named `id` that
// is a non-empty string. If this function returns undefined, it means it is an
// invalid request and the repository should not be called
const parseGetPathRequest = (value: unknown): GetPathRequest | undefined => {
    if (!isRecord(value)) {
        return undefined;
    }
    if (
        Object.keys(value).some((key) => key !== 'id') ||
        typeof value.id !== 'string' ||
        value.id.trim().length === 0
    ) {
        return undefined;
    }
    return { id: value.id };
};

// Parse the parameters for request that contain a filter. It expects to have an
// optional key named `filter` that is an object with the query parameters. If
// this function returns undefined, it means it is an invalid request and the
// repository function should not be called
const parsePathFilterRequest = (value: unknown): PathFilterRequest | undefined => {
    if (value === undefined || value === null) {
        return { filter: {} };
    }
    if (!isRecord(value)) {
        return undefined;
    }
    if (Object.keys(value).some((key) => key !== 'filter')) {
        return undefined;
    }

    const filter = parsePathQueryFilter(value.filter);
    return filter === undefined ? undefined : { filter };
};

const registerPathRepositoryRoute = <TRequest, TResult>(
    socket: EventEmitter,
    routeName: string,
    parseRequest: (value: unknown) => TRequest | undefined,
    handler: (repository: IPathRepository, request: TRequest) => Promise<TResult>,
    errorMessage: string
): void => {
    socket.on(routeName, async (rawRequest: unknown, callback: (status: Status.Status<TResult>) => void) => {
        if (typeof callback !== 'function') {
            console.log(`Route ${routeName} called without a callback as second parameter. Ignoring`);
            return;
        }

        const request = parseRequest(rawRequest);
        if (request === undefined) {
            callback(Status.createError('Invalid request'));
            return;
        }

        try {
            // Use a separate instance of the repository for each request. It's
            // not expensive to construct and won't pollute memory in the
            // meantime.
            // FIXME Eventually implement data access control to data with the user
            const repository = new BackendPathRepository();
            callback(Status.createOk(await handler(repository, request)));
        } catch (error) {
            console.error(`Error handling ${routeName}`, error);
            callback(Status.createError(TrError.isTrError(error) ? error.export() : errorMessage));
        }
    });
};

/**
 * Register socket routes for the public path repository API.
 *
 * @param {EventEmitter} socket The socket to listen on
 * @param {number} _userId The ID of the user connecting to this socket.
 * Used for access control
 */
export default function registerPathRepositorySocketRoutes(socket: EventEmitter, _userId: number): void {
    registerPathRepositoryRoute(
        socket,
        'transitPaths.getPath',
        parseGetPathRequest,
        (repository, request): Promise<Path> => repository.getPath(request.id),
        'Error getting path'
    );

    registerPathRepositoryRoute(
        socket,
        'transitPaths.getPathGeojsonCollection',
        parsePathFilterRequest,
        (repository, request) => repository.getPathGeojsonCollection(request.filter ?? {}),
        'Error getting path GeoJSON collection'
    );

    registerPathRepositoryRoute(
        socket,
        'transitPaths.getPathSummaries',
        parsePathFilterRequest,
        (repository, request) => repository.getPathSummaries(request.filter ?? {}),
        'Error getting path summaries'
    );

    registerPathRepositoryRoute(
        socket,
        'transitPaths.getPathObjects',
        parsePathFilterRequest,
        (repository, request) => repository.getPathObjects(request.filter ?? {}),
        'Error getting path objects'
    );
}
