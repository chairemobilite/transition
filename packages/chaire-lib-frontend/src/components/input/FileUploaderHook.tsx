/*
 * Copyright 2022, Polytechnique Montreal and contributors
 *
 * This file is licensed under the MIT License.
 * License text available at https://opensource.org/licenses/MIT
 */
import { useState } from 'react';
import serviceLocator from 'chaire-lib-common/lib/utils/ServiceLocator';
import type { FileUploadOptions, FileUploadStatus } from 'chaire-lib-common/lib/utils/files/fileUpload/types';
import { uploadFileInChunks } from '../../services/fileUpload';

export const useFileUploader = (autoImport = true, progressName = 'UploadingFile') => {
    const [uploadStatus, setUploadStatus] = useState<FileUploadStatus>({ status: 'notUploaded' });

    const onStatus = (status: FileUploadStatus) => {
        setUploadStatus(status);
        switch (status.status) {
        case 'uploading':
            serviceLocator.eventManager.emit('progress', { name: progressName, progress: status.progress });
            break;
        case 'completed':
            serviceLocator.eventManager.emit('progress', { name: progressName, progress: 1.0 });
            // FIXME This hook should not handle the autoImport, it should be handled by the calling component, with socket events
            if (autoImport) {
                serviceLocator.eventManager.emit('progress', { name: 'Importing', progress: 0.0 });
            }
            break;
        case 'error':
            console.log('File upload error!', status.error);
            break;
        }
    };

    const upload = async (file: File, options: FileUploadOptions) => {
        await uploadFileInChunks(file, options, onStatus);
    };

    /**
     * Reset the file upload status to not uploaded, if the file changes
     */
    const resetFileUpload = () => {
        setUploadStatus({ status: 'notUploaded' });
    };

    return { upload, uploadStatus, resetFileUpload };
};
