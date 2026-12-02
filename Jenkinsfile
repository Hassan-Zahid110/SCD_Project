pipeline {
  agent any
  environment {
    TAG = "${env.GIT_COMMIT.take(7)}"
    IMAGE = "ghcr.io/your-org/idea-validator-gateway:${TAG}"
  }
  triggers {
    pollSCM('H/2 * * * *')
    cron('0 2 * * *')
  }
  stages {
    stage('Checkout & Test') {
      steps {
        sh 'npm ci && npm run lint && npm test'
      }
    }
    stage('Build & Tag by Commit SHA') {
      steps {
        sh "docker build -t ${IMAGE} ."
      }
    }
    stage('Push to Registry') {
      steps {
        sh "docker push ${IMAGE}"
      }
    }
    stage('Deploy to Test Cluster') {
      steps {
        withCredentials([file(credentialsId: 'k8s-kubeconfig', variable: 'KUBECONFIG')]) {
          sh "kubectl -n idea-validator set image deploy/gateway-ui gateway-ui=${IMAGE}"
          sh 'kubectl -n idea-validator rollout status deploy/gateway-ui --timeout=120s'
        }
      }
    }
    stage('Smoke Test') {
      steps {
        sh 'curl -fsS http://gateway-ui.idea-validator.svc.cluster.local/api/ready'
      }
    }
    stage('Nightly Full Evaluation') {
      when { triggeredBy 'TimerTrigger' }
      steps {
        sh 'npm test'
      }
    }
  }
  post {
    failure {
      echo 'Pipeline failed — stopping delivery. Rollback with: kubectl -n idea-validator rollout undo deploy/gateway-ui'
    }
  }
}
