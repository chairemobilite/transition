/*
 * Copyright 2026, Polytechnique Montreal and contributors
 *
 * This file is licensed under the MIT License.
 * License text available at https://opensource.org/licenses/MIT
 */
import path from 'path';
import { directoryManager } from 'chaire-lib-backend/lib/utils/filesystem/directoryManager';
import { getUploadKinds, getUploadedFilePath } from '../uploadKinds';

describe('Upload kinds', () => {
    const absoluteUserDir = '/path/to/userData/3';

    test('Every kind saves a file directly in a directory of the user', () => {
        Object.values(getUploadKinds(absoluteUserDir)).forEach((uploadKind) => {
            expect(path.dirname(uploadKind.directory)).toEqual(absoluteUserDir);
            expect(path.basename(uploadKind.fileName)).toEqual(uploadKind.fileName);
            expect(['', '.', '..']).not.toContain(uploadKind.fileName);
        });
    });

    test('Only the objects and gtfs are imported', () => {
        const uploadKinds = getUploadKinds(absoluteUserDir);
        expect(uploadKinds.importNodes.importer).toEqual(
            expect.objectContaining({ type: 'importerObject', objectsName: 'nodes' })
        );
        expect(uploadKinds.gtfs.importer?.type).toEqual('function');
        expect(uploadKinds.batchRouting.importer).toBeUndefined();
        expect(uploadKinds.batchAccessMap.importer).toBeUndefined();
    });

    test('Get the path of an uploaded file', () => {
        expect(getUploadedFilePath(3, 'batchRouting')).toEqual(
            path.join(directoryManager.userDataDirectory, '3', 'imports', 'batchRouting.csv')
        );
        expect(getUploadedFilePath(3, 'gtfs')).toEqual(
            path.join(directoryManager.userDataDirectory, '3', 'gtfs', 'import.zip')
        );
    });
});
