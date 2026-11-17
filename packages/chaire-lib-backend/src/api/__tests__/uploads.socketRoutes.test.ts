/*
 * Copyright 2025, Polytechnique Montreal and contributors
 *
 * This file is licensed under the MIT License.
 * License text available at https://opensource.org/licenses/MIT
 */
import { EventEmitter } from 'events';

import { fileManager } from '../../utils/filesystem/fileManager';
import uploadRoutes, { UploadDefinition } from '../uploads.socketRoutes';
import { FileUploadStatus } from 'chaire-lib-common/lib/utils/files/fileUpload/types';

// Mock queries and file system
jest.mock('../../utils/filesystem/fileManager', () => ({
    fileManager: {
        fileExistsAbsolute: jest.fn().mockReturnValue(true),
        readFileAbsolute: jest.fn(),
        writeFileAbsolute: jest.fn().mockReturnValue('file'),
        appendFileAbsolute: jest.fn().mockReturnValue('file'),
        directoryManager: {
            createDirectoryIfNotExistsAbsolute: jest.fn().mockReturnValue(true),
        }
    }
}));
const writeFileAbsoluteMock = fileManager.writeFileAbsolute as jest.MockedFunction<typeof fileManager.writeFileAbsolute>;
const appendFileAbsoluteMock = fileManager.appendFileAbsolute as jest.MockedFunction<typeof fileManager.appendFileAbsolute>;
const createDirectoryMock = fileManager.directoryManager.createDirectoryIfNotExistsAbsolute as jest.MockedFunction<typeof fileManager.directoryManager.createDirectoryIfNotExistsAbsolute>;

const socketStub = new EventEmitter();
const importerMock = jest.fn();
const objectImportMock = jest.fn().mockResolvedValue(true);
// The event is named after the imported objects, not the kind of upload
const importedEventListener = jest.fn();
socketStub.on('importer.myObjectsImported', importedEventListener);
const absoluteUserDir = '/absolute/user/dir';
const importDir = `${absoluteUserDir}/imports`;
const customDir = `${absoluteUserDir}/custom`;
// The upload definitions of this test
const uploadDefinitions: { [kind: string]: UploadDefinition } = {
    plain: { directory: importDir, fileName: 'plain.txt' },
    imported: {
        directory: customDir,
        fileName: 'imported.zip',
        importer: { type: 'function', fct: importerMock }
    },
    importObjects: {
        directory: importDir,
        fileName: 'objects.json',
        importer: {
            type: 'importerObject',
            objectsName: 'myObjects',
            object: { import: objectImportMock, attributes: { count: 3 } }
        }
    }
};
uploadRoutes(socketStub as any, absoluteUserDir, uploadDefinitions, {
    chunkSizeMB: 2,
    overwriteExistingFile: true
});

// Upload the chunks of a file and wait for the upload to be completed or in error
const uploadChunks = (kind: string, chunks: Buffer[]): Promise<jest.Mock> =>
    new Promise((resolve) => {
        const progressCallback = jest.fn().mockImplementation((response: FileUploadStatus) => {
            if (response.status === 'completed' || response.status === 'error') {
                resolve(progressCallback);
            }
        });
        chunks.forEach((chunk, chunkIndex) =>
            socketStub.emit(
                `uploadFileChunk.${kind}`,
                chunk,
                { chunkIndex, totalChunks: chunks.length },
                progressCallback
            )
        );
    });

beforeEach(() => {
    jest.clearAllMocks();
});

describe('Upload routes', () => {
    test.each(Object.keys(uploadDefinitions))('Route for the %s kind defined in this test', (kind) => {
        expect(socketStub.listenerCount(`uploadFileChunk.${kind}`)).toEqual(1);
    });

    test('No route for the properties of all objects', () => {
        expect(socketStub.listenerCount('uploadFileChunk.constructor')).toEqual(0);
        expect(socketStub.listenerCount('uploadFileChunk.__proto__')).toEqual(0);
    });

    test('Get the chunk size', () => {
        const callback = jest.fn();
        socketStub.emit('getChunkSize', callback);
        expect(callback).toHaveBeenCalledWith(2 * 1024 * 1024);
    });
});

describe('Upload file chunks', () => {
    // Mock some chunks
    const chunk1 = Buffer.from('chunk1content');
    const chunk2 = Buffer.from('chunk2content');

    test('Save chunks to the file of the kind and finalize upload', async () => {
        const progressCallback = await uploadChunks('plain', [chunk1, chunk2]);

        expect(createDirectoryMock).toHaveBeenCalledWith(importDir);
        expect(writeFileAbsoluteMock).toHaveBeenCalledWith(`${importDir}/plain.txt`, chunk1);
        expect(appendFileAbsoluteMock).toHaveBeenCalledWith(`${importDir}/plain.txt`, chunk2);
        expect(progressCallback).toHaveBeenCalledWith({ status: 'uploading', progress: 0.5 });
        expect(progressCallback).toHaveBeenCalledWith({ status: 'completed' });
        expect(importerMock).not.toHaveBeenCalled();
    });

    test('Kind with an import function, called after the last chunk', async () => {
        const progressCallback = await uploadChunks('imported', [chunk1, chunk2]);

        expect(writeFileAbsoluteMock).toHaveBeenCalledWith(`${customDir}/imported.zip`, chunk1);
        expect(appendFileAbsoluteMock).toHaveBeenCalledWith(`${customDir}/imported.zip`, chunk2);
        expect(importerMock).toHaveBeenCalledTimes(1);
        expect(importerMock).toHaveBeenCalledWith(socketStub, absoluteUserDir, `${customDir}/imported.zip`);
        expect(progressCallback).toHaveBeenCalledWith({ status: 'completed' });
    });

    test('File in a single chunk', async () => {
        const progressCallback = await uploadChunks('plain', [chunk1]);

        expect(writeFileAbsoluteMock).toHaveBeenCalledWith(`${importDir}/plain.txt`, chunk1);
        expect(appendFileAbsoluteMock).not.toHaveBeenCalled();
        expect(progressCallback).toHaveBeenCalledTimes(1);
        expect(progressCallback).toHaveBeenCalledWith({ status: 'completed' });
    });

    test('Kind with an importer object', async () => {
        const imported = new Promise((resolve) => importedEventListener.mockImplementationOnce(resolve));
        await uploadChunks('importObjects', [chunk1, chunk2]);
        const importedAttributes = await imported;

        expect(objectImportMock).toHaveBeenCalledWith(`${importDir}/objects.json`);
        expect(importedAttributes).toEqual({ count: 3 });
    });

    test('Arbitrary error during import', async () => {
        // The progress callback is called with completed when the file is
        // written, then with an error when the importer throws, in the same call
        importerMock.mockImplementationOnce(() => {
            throw new Error('Some error');
        });
        const progressCallback = await uploadChunks('imported', [chunk1]);

        expect(progressCallback).toHaveBeenNthCalledWith(1, { status: 'completed' });
        expect(progressCallback).toHaveBeenNthCalledWith(2, { status: 'error', error: 'ErrorUploadingChunk' });
        expect(importerMock).toHaveBeenCalled();
    });

    test('Error writing first chunk', async () => {
        writeFileAbsoluteMock.mockReturnValueOnce(null);
        const progressCallback = await uploadChunks('plain', [chunk1]);

        expect(writeFileAbsoluteMock).toHaveBeenCalledWith(`${importDir}/plain.txt`, chunk1);
        expect(progressCallback).toHaveBeenCalledWith({ status: 'error', error: 'CannotWriteChunk' });
    });

    test('Error appending subsequent chunk', async () => {
        appendFileAbsoluteMock.mockReturnValueOnce(null);
        const progressCallback = await uploadChunks('imported', [chunk1, chunk2]);

        expect(writeFileAbsoluteMock).toHaveBeenCalledWith(`${customDir}/imported.zip`, chunk1);
        expect(appendFileAbsoluteMock).toHaveBeenCalledWith(`${customDir}/imported.zip`, chunk2);
        expect(progressCallback).toHaveBeenCalledWith({ status: 'uploading', progress: 0.5 });
        expect(progressCallback).toHaveBeenCalledWith({ status: 'error', error: 'CannotWriteChunk' });
        expect(importerMock).not.toHaveBeenCalled();
    });
});
