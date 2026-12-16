/*
 * Copyright 2022, Polytechnique Montreal and contributors
 *
 * This file is licensed under the MIT License.
 * License text available at https://opensource.org/licenses/MIT
 */
import { EventEmitter } from 'events';

import * as Status from 'chaire-lib-common/lib/utils/Status';
import type {
    PathGeojsonProperties,
    PathQueryFilter,
    PathSummaryData
} from 'transition-common/lib/services/path/IPathRepository';
import type Path from 'transition-common/lib/services/path/Path';
import BackendPathRepository from '../../../services/transitObjects/transitPaths/BackendPathRepository';
import pathRepositorySocketRoutes from '../pathRepository.socketRoutes';
import TrError from 'chaire-lib-common/lib/utils/TrError';

jest.mock('../../../services/transitObjects/transitPaths/BackendPathRepository');

const MockBackendPathRepository = jest.mocked(BackendPathRepository);
const repository = jest.mocked(new BackendPathRepository());
const socket = new EventEmitter();

const emitRoute = <T>(routeName: string, request: unknown): Promise<Status.Status<T>> =>
    new Promise((resolve) => socket.emit(routeName, request, resolve));

beforeAll(() => {
    pathRepositorySocketRoutes(socket, 1);
});

beforeEach(() => {
    jest.clearAllMocks();
    MockBackendPathRepository.mockImplementation(() => repository);
});

describe('transitPaths.getPath', () => {
    test('calls the repository with the requested ID', async () => {
        const path = { id: 'path-id' } as Path;
        repository.getPath.mockResolvedValue(path);

        const status = await emitRoute<Path>('transitPaths.getPath', { id: path.id });

        expect(Status.isStatusOk(status)).toBe(true);
        expect(Status.unwrap(status)).toBe(path);
        expect(repository.getPath).toHaveBeenCalledWith(path.id);
        expect(MockBackendPathRepository).toHaveBeenCalledTimes(1);
    });

    test('backend repository throws an error', async () => {
        const path = { id: 'path-id' } as Path;
        repository.getPath.mockRejectedValue(new TrError('error reading path', 'PATH0001'));

        const status = await emitRoute<Path>('transitPaths.getPath', { id: path.id });

        expect(Status.isStatusError(status)).toBe(true);
        expect(Status.isStatusError(status) ? status.error : '').toEqual({"error": "error reading path", "errorCode": "PATH0001", "localizedMessage": ""});
        expect(repository.getPath).toHaveBeenCalledWith(path.id);
        expect(MockBackendPathRepository).toHaveBeenCalledTimes(1);
    });

    test.each([undefined, null, 'path-id', {}, { id: '' }, { id: 123 }, { id: 'path-id', unexpected: true }])(
        'rejects invalid request %p',
        async (request) => {
            const status = await emitRoute<Path>('transitPaths.getPath', request);

            expect(Status.isStatusError(status)).toBe(true);
            expect(repository.getPath).not.toHaveBeenCalled();
            expect(MockBackendPathRepository).not.toHaveBeenCalled();
        }
    );
});

const validFilterValues = [
    { filter: { lineIds: ['line-id'] } },
    { filter: { agencyIds: ['agency-id', 'agency-id2'] } },
    { filter: { lineIds: ['line-id'], pathIds: ['path-id'] } },
    {},
    undefined,
    null
];

const invalidFilterValues = [
    { filter: false },
    { filter: { agencyIds: [false] } },
    { filter: { extra: 'field' } },
    { unknownField: ['agency-id'] },
    { filter: { lineIds: ['line-id'] }, unexpected: 'something' },
    ['agency-id'],
    'agency-id',
    1234321432
];

describe('transitPaths.getPathGeojsonCollection', () => {
    test.each(validFilterValues)('calls the repository with the requested filter %p', async (request) => {
        const collection: GeoJSON.FeatureCollection<GeoJSON.LineString, PathGeojsonProperties> = {
            type: 'FeatureCollection',
            features: []
        };
        repository.getPathGeojsonCollection.mockResolvedValue(collection);

        const status = await emitRoute<typeof collection>('transitPaths.getPathGeojsonCollection', request);

        expect(Status.isStatusOk(status)).toBe(true);
        expect(Status.unwrap(status)).toBe(collection);
        expect(repository.getPathGeojsonCollection).toHaveBeenCalledWith(request?.filter ?? {});
    });

    test.each(invalidFilterValues)('rejects invalid filter %p', async (request) => {
        const status = await emitRoute<GeoJSON.FeatureCollection>(
            'transitPaths.getPathGeojsonCollection',
            request
        );

        expect(Status.isStatusError(status)).toBe(true);
        expect(repository.getPathGeojsonCollection).not.toHaveBeenCalled();
    });
});

describe('transitPaths.getPathSummaries', () => {
    test.each(validFilterValues)('calls the repository with the requested filter', async (request) => {
        const summaries: PathSummaryData[] = [];
        repository.getPathSummaries.mockResolvedValue(summaries);

        const status = await emitRoute<PathSummaryData[]>('transitPaths.getPathSummaries', request);

        expect(Status.isStatusOk(status)).toBe(true);
        expect(Status.unwrap(status)).toBe(summaries);
        expect(repository.getPathSummaries).toHaveBeenCalledWith(request?.filter ?? {});
    });

    test.each(invalidFilterValues)('rejects invalid filter %p', async (request) => {
        const status = await emitRoute<PathSummaryData[]>('transitPaths.getPathSummaries', request);

        expect(Status.isStatusError(status)).toBe(true);
        expect(repository.getPathSummaries).not.toHaveBeenCalled();
    });
});

describe('transitPaths.getPathObjects', () => {
    test.each(validFilterValues)('calls the repository with the requested filter', async (request) => {
        const paths: Path[] = [];
        repository.getPathObjects.mockResolvedValue(paths);

        const status = await emitRoute<Path[]>('transitPaths.getPathObjects', request);

        expect(Status.isStatusOk(status)).toBe(true);
        expect(Status.unwrap(status)).toBe(paths);
        expect(repository.getPathObjects).toHaveBeenCalledWith(request?.filter ?? {});
    });

    test.each(invalidFilterValues)('rejects invalid filter %p', async (request) => {
        const status = await emitRoute<Path[]>('transitPaths.getPathObjects', request);

        expect(Status.isStatusError(status)).toBe(true);
        expect(repository.getPathObjects).not.toHaveBeenCalled();
    });
});
