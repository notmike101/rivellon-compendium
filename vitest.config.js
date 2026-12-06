export default {
    test: {
        projects: [
            {
                test: {
                    name: 'unit',
                    environment: 'node',
                    include: ['tests/unit/**/*.test.js'],
                },
            },
            {
                test: {
                    name: 'native',
                    environment: 'node',
                    include: ['tests/native/**/*.test.js'],
                },
            },
        ],
    },
};
