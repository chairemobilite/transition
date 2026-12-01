/*
 * Copyright Polytechnique Montreal and contributors
 *
 * This file is licensed under the MIT License.
 * License text available at https://opensource.org/licenses/MIT
 */
import * as React from 'react';
import { render, screen, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom';
import { Provider } from 'react-redux';
import { MemoryRouter } from 'react-router';

import config from 'chaire-lib-common/lib/config/shared/project.config';
import configureStore from '../../../store/configureStore';
import Header from '../Header';

// The header reads its title and languages from the shared project configuration
config.title = { en: 'Test' };
config.languages = [];

const renderHeader = (props: { path: string; showLogin?: boolean }) => {
    const store = configureStore({ auth: { isAuthenticated: false } });
    return render(
        <Provider store={store}>
            <MemoryRouter>
                <Header appName="test" {...props} />
            </MemoryRouter>
        </Provider>
    );
};

afterEach(cleanup);

describe('Header login link', () => {
    test.each([
        { description: 'shown by default', path: '/', showLogin: undefined, expectedVisible: true },
        { description: 'shown when showLogin is true', path: '/', showLogin: true, expectedVisible: true },
        { description: 'hidden when showLogin is false', path: '/', showLogin: false, expectedVisible: false },
        { description: 'hidden on the login page', path: '/login', showLogin: true, expectedVisible: false }
    ])('$description', ({ path, showLogin, expectedVisible }) => {
        renderHeader({ path, showLogin });
        const loginLink = screen.queryByRole('link', { name: /login/i });
        if (expectedVisible) {
            expect(loginLink).toHaveAttribute('href', '/login');
        } else {
            expect(loginLink).not.toBeInTheDocument();
        }
    });
});
