/*
 * Copyright 2024, Polytechnique Montreal and contributors
 *
 * This file is licensed under the MIT License.
 * License text available at https://opensource.org/licenses/MIT
 */
import express from 'express';
import type { PassportStatic } from 'passport';
import tokensDbQueries from 'chaire-lib-backend/lib/models/db/tokens.db.queries';
import transitObjectDataHandlers from '../services/transitObjects/TransitObjectsDataHandler';
import type { RoutingOrTransitMode } from 'chaire-lib-common/lib/config/routingModes';
import osrmProcessManager from 'chaire-lib-backend/lib/utils/processManagers/OSRMProcessManager';
import TransitAccessibilityMapRouting, {
    type AccessibilityMapAttributes,
    isAccessibilityPolygonCalculationMethod
} from 'transition-common/lib/services/accessibilityMap/TransitAccessibilityMapRouting';
import type { TransitRoutingAttributes } from 'transition-common/lib/services/transitRouting/TransitRouting';
import {
    type AccessibilityMapCalculationResult,
    type RouteCalculationResultParamsByMode,
    calculateAccessibilityMap,
    calculateRoute
} from '../services/routingCalculation/RoutingCalculator';
import * as Status from 'chaire-lib-common/lib/utils/Status';
import { getAttributesOrDefault } from '../services/accessibilityMap/TransitAccessibilityMapCalculator';
import type { FeatureCollection, LineString, Point } from 'geojson';
import PathsAPIResponse from './public/PathsAPIResponse';
import NodesAPIResponse from './public/NodesAPIResponse';
import ScenariosAPIResponse from './public/ScenariosAPIResponse';
import RoutingModesAPIResponse from './public/RoutingModesAPIResponse';
import RouteAPIResponse from './public/RouteAPIResponse';
import AccessibilityMapAPIResponse from './public/AccessibilityMapAPIResponse';
import { validateAndCreateTripRoutingAttributes } from 'chaire-lib-common/lib/services/routing/RoutingAttributes';
import {
    validateAndCreateSummaryAttributes,
    type SummaryQueryAttributes
} from 'chaire-lib-common/lib/services/routing/SummaryAttributes';
import TrError from 'chaire-lib-common/lib/utils/TrError';
import trRoutingService from 'chaire-lib-backend/lib/utils/trRouting/TrRoutingServiceBackend';
import type { SummaryResponse } from 'chaire-lib-common/lib/api/TrRouting/trRoutingApiV2';
import AgenciesAPIResponse from './public/AgenciesAPIResponse';
import ServicesAPIResponse from './public/ServicesAPIResponse';
import LinesAPIResponse from './public/LinesAPIResponse';

const CURRENT_API_VERSION = 1.1;

export default function (app: express.Express, passport: PassportStatic) {
    // Flow to get an API token. API clients send their credentials to this
    // route and get the token in the response, they usually never had a
    // session on the website and none is created here:
    //
    // 1. Validate that the username or email and the password are in the
    //    request body, before running the login strategy.
    // 2. Verify the credentials with the local login strategy. With a custom
    //    callback, passport does not log the user in, it only passes the
    //    result of the verification to the callback, which must handle every
    //    case:
    //    - an error: unknown user, wrong password or database error
    //    - no error, but no user: the credentials are correct, but the user
    //      cannot log in, for example if their account is not confirmed. This
    //      is not an error for passport, so it must be rejected explicitly.
    //    - the user: the credentials are valid and the user can log in
    // 3. Issue the token for the user returned by the strategy, never for a
    //    user looked up again from the request, which may not be the one whose
    //    credentials were verified.
    app.use('/token', (req, res, next) => {
        // 1. Validate the credentials. The body can be undefined if the
        // request has none. The login strategy also reads the query string,
        // so this also makes sure the credentials are not in the URL.
        const credentials = req.body ?? {};
        if (!credentials.usernameOrEmail) {
            const message = 'MissingUsernameOrEmail';
            console.error(message);
            return res.status(400).send(message);
        }
        if (!credentials.password) {
            const message = 'MissingPassword';
            console.error(message);
            return res.status(400).send(message);
        }

        // 2. Verify the credentials
        passport.authenticate('local-login', { session: false }, (err, user, info) => {
            if (err) {
                console.error(err);

                if (err === 'UnknownUser' || err === 'PasswordsDontMatch') {
                    return res.status(401).send(err);
                } else {
                    const message = 'Internal Server Error';
                    return res.status(500).send(message);
                }
            }

            if (!user) {
                const message = typeof info?.message === 'string' ? info.message : 'Unauthorized';
                return res.status(401).send(message);
            }

            // Keep the authenticated user for the next handler
            res.locals.authenticatedUserId = user.id;
            next();
        })(req, res, next);
    });

    app.post('/token', async (req, res, _next) => {
        try {
            // 3. Issue the token for the authenticated user
            const token = await tokensDbQueries.getOrCreate(res.locals.authenticatedUserId);
            res.status(200).send(token);
        } catch (error) {
            console.error(error);
            const message = 'Internal Server Error';
            res.status(500).send(message);
        }
    });

    app.get('/api/versions', async (_req, res, _next) => {
        res.status(200).json([String(CURRENT_API_VERSION)]);
    });

    const router = express.Router();

    router.use('/', (req, res, next) => {
        passport.authenticate('bearer-strategy', { session: false }, (err, user, _info) => {
            if (err) {
                console.error(err);
                if (err === 'DatabaseTokenExpired') {
                    return res.status(401).send(err);
                } else if (
                    err === 'DatabaseNoUserMatchesProvidedToken' ||
                    err === 'DatabaseNoUserMatchesToken' ||
                    err === 'InvalidToken'
                ) {
                    const message = 'Unauthorized';
                    return res.status(401).send(message);
                } else {
                    const message = 'Internal Server Error';
                    return res.status(500).send(message);
                }
            }

            // A missing or malformed token gives no error, only no user
            if (!user) {
                const message = 'Unauthorized';
                return res.status(401).send(message);
            }

            next();
        })(req, res, next);
    });

    router.get('/paths', async (req, res, next) => {
        try {
            const status = await transitObjectDataHandlers.paths.geojsonCollection!();
            const result = Status.unwrap(status) as { type: 'geojson'; geojson: FeatureCollection<LineString> };
            const response: PathsAPIResponse = new PathsAPIResponse(result.geojson);
            res.status(200).json(response.getResponse());
        } catch (error) {
            next(error);
        }
    });

    router.get('/nodes', async (req, res, next) => {
        try {
            const status = await transitObjectDataHandlers.nodes.geojsonCollection!();
            const result = Status.unwrap(status) as { type: 'geojson'; geojson: FeatureCollection<Point> };
            const response: NodesAPIResponse = new NodesAPIResponse(result.geojson);
            res.status(200).json(response.getResponse());
        } catch (error) {
            next(error);
        }
    });

    router.get('/scenarios', async (req, res, next) => {
        try {
            const scenarios = await transitObjectDataHandlers.scenarios.collection!(null);
            const response: ScenariosAPIResponse = new ScenariosAPIResponse(scenarios.collection);
            res.status(200).json(response.getResponse());
        } catch (error) {
            next(error);
        }
    });

    router.get('/agencies', async (req, res, next) => {
        try {
            const agencies = await transitObjectDataHandlers.agencies.collection!(null);
            const response: AgenciesAPIResponse = new AgenciesAPIResponse(agencies.collection);
            res.status(200).json(response.getResponse());
        } catch (error) {
            next(error);
        }
    });

    router.get('/services', async (req, res, next) => {
        try {
            const services = await transitObjectDataHandlers.services.collection!(null);
            const response: ServicesAPIResponse = new ServicesAPIResponse(services.collection);
            res.status(200).json(response.getResponse());
        } catch (error) {
            next(error);
        }
    });

    router.get('/lines', async (req, res, next) => {
        try {
            // TODO Add an agency parameter to filter the lines for a specific agency
            const lines = await transitObjectDataHandlers.lines.collection!(null);
            const response: LinesAPIResponse = new LinesAPIResponse(lines.collection);
            res.status(200).json(response.getResponse());
        } catch (error) {
            next(error);
        }
    });

    router.get('/routing-modes', async (req, res, next) => {
        try {
            const routingModes: RoutingOrTransitMode[] = await osrmProcessManager.availableRoutingModes();
            routingModes.push('transit');
            const response: RoutingModesAPIResponse = new RoutingModesAPIResponse(routingModes);
            res.status(200).json(response.getResponse());
        } catch (error) {
            next(error);
        }
    });

    router.post('/summary', async (req, res, next) => {
        try {
            const body: SummaryQueryAttributes = req.body;
            const summaryAttributes = validateAndCreateSummaryAttributes(body);
            const summaryResults: SummaryResponse = await trRoutingService.summary(summaryAttributes);
            res.status(200).json(summaryResults);
        } catch (error) {
            next(error);
        }
    });

    router.post('/route', async (req, res, next) => {
        const calculationAttributes: TransitRoutingAttributes = req.body;
        const withGeojson = req.query.withGeojson === 'false' ? false : true;
        try {
            // FIXME Convert the attributes to RoutingAttributes
            const {
                departureTimeSecondsSinceMidnight,
                arrivalTimeSecondsSinceMidnight,
                originGeojson,
                destinationGeojson,
                ...rest
            } = calculationAttributes;
            // Make sure the geojson features have properties for the validity check
            if (originGeojson && originGeojson.type === 'Feature' && originGeojson.properties === undefined) {
                originGeojson.properties = {};
            }
            if (
                destinationGeojson &&
                destinationGeojson.type === 'Feature' &&
                destinationGeojson.properties === undefined
            ) {
                destinationGeojson.properties = {};
            }
            const routingAttributes = validateAndCreateTripRoutingAttributes({
                ...rest,
                originGeojson,
                destinationGeojson,
                timeSecondsSinceMidnight:
                    typeof arrivalTimeSecondsSinceMidnight === 'number'
                        ? arrivalTimeSecondsSinceMidnight
                        : departureTimeSecondsSinceMidnight,
                timeType: arrivalTimeSecondsSinceMidnight !== undefined ? 'arrival' : 'departure'
            });

            const routingResult: RouteCalculationResultParamsByMode = await calculateRoute(
                routingAttributes,
                withGeojson
            );
            const response: RouteAPIResponse = new RouteAPIResponse({
                queryParams: routingAttributes,
                resultParams: routingResult
            });
            res.status(200).json(response.getResponse());
        } catch (error) {
            console.log(error);
            if (TrError.isTrError(error) && error.getCode() === 'tripRoutingQueryAttributesValidationError') {
                return res.status(400).send(error.message);
            }
            next(error);
        }
    });

    router.post('/accessibility', async (req, res, next) => {
        const calculationAttributes: AccessibilityMapAttributes = req.body;
        const withGeojson = req.query.withGeojson === 'false' ? false : true;
        try {
            if (!calculationAttributes.locationGeojson) {
                const message = 'There should be a valid location';
                return res.status(400).send(message);
            }
            if (
                calculationAttributes.polygonCalculationMethod !== undefined &&
                !isAccessibilityPolygonCalculationMethod(calculationAttributes.polygonCalculationMethod)
            ) {
                const message =
                    'Validation failed for routing attributes:\nPolygonCalculationMethodIsInvalid';
                return res.status(400).send(message);
            }
            const attributes = getAttributesOrDefault(calculationAttributes);
            const routing = new TransitAccessibilityMapRouting(attributes);
            if (!routing.validate()) {
                const formattedErrors = routing.errors.map((e) => e.split(':').pop());
                const message = 'Validation failed for routing attributes:\n' + formattedErrors.join('\n');
                return res.status(400).send(message);
            }

            const routingResult: AccessibilityMapCalculationResult = await calculateAccessibilityMap(
                routing,
                withGeojson
            );
            const response: AccessibilityMapAPIResponse = new AccessibilityMapAPIResponse({
                queryParams: attributes,
                resultParams: routingResult
            });
            res.status(200).json(response.getResponse());
        } catch (error) {
            next(error);
        }
    });

    // This is the default error handler used for the API, but all errors here are returned with the HTTP status code 500.
    // When relevant, more specific checks should be done within individual endpoints to return a more appropriate status code.
    router.use((err, _req, res, _next) => {
        console.error(err);

        const message = 'Internal Server Error';
        res.status(500).send(message);
    });

    app.use('/api/v1', router);
}
